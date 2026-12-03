import { useCallback, useEffect, useState } from 'react';
import { AIModelModal, DEFAULT_SERVER_AI_CONFIG } from './components/AIModelModal';
import { AuthModal } from './components/AuthModal';
import { ConnectionsDrawer } from './components/ConnectionsDrawer';
import { ErrorView } from './components/ErrorView';
import { HistoryDrawer } from './components/HistoryDrawer';
import { Step1Upload } from './components/Step1Upload';
import { Step2Progress } from './components/Step2Progress';
import { Step3Clarification } from './components/Step3Clarification';
import { Step4Approval } from './components/Step4Approval';
import { Step5Results } from './components/Step5Results';
import { TopHeader } from './components/TopHeader';
import { useAuth } from './context/AuthContext';
import { useAIProviderInfo } from './hooks/useAIProviderInfo';
import {
  analyzeDiagram,
  isUsingMocks,
  mapERModelToSummary,
  recompileDirectPreview,
  resumeProjectFromHistory,
  resumeWorkflow,
} from './services/api';
import * as saasApi from './services/saasApi';
import type { DatabaseConnectionSummary, ERModelPayload, ProjectDetailData } from './types/saas';
import type {
  AgentStepLog,
  AIConfigMode,
  AIModelConfig,
  CompletedResponse,
  ErrorResponse,
  NeedsApprovalResponse,
  NeedsClarificationResponse,
  PipelineStageId,
  WizardStep,
  WorkflowMode,
  WorkflowResponse,
} from './types/workflow';

type WorkflowViewState =
  | { kind: 'upload' }
  | { kind: 'progress'; stage: PipelineStageId; phaseLabel: string }
  | { kind: 'clarification'; data: NeedsClarificationResponse }
  | { kind: 'approval'; data: NeedsApprovalResponse }
  | { kind: 'completed'; data: CompletedResponse }
  | { kind: 'error'; data: ErrorResponse };

const AI_SESSION_STORAGE_KEY = 'sketch2schema_ai_config';

function loadInitialAIConfig(): AIModelConfig {
  try {
    const raw = sessionStorage.getItem(AI_SESSION_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_SERVER_AI_CONFIG, ...(JSON.parse(raw) as Partial<AIModelConfig>) };
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SERVER_AI_CONFIG;
}

export default function App() {
  const isLiveBackend = !isUsingMocks();
  const { user, loading: authLoading } = useAuth();
  const { aiInfo, health } = useAIProviderInfo();
  const [aiConfig, setAiConfig] = useState<AIModelConfig>(loadInitialAIConfig);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiModalPrompt, setAiModalPrompt] = useState<string | null>(null);
  const [aiModalPreferredTab, setAiModalPreferredTab] = useState<AIConfigMode | null>(null);
  const [pendingAnalyzeAfterAI, setPendingAnalyzeAfterAI] = useState(false);

  const needsUserAiKey = Boolean(
    isLiveBackend &&
      health &&
      health.ai_key_configured === false &&
      aiConfig.mode === 'server',
  );

  // Step 1 form state
  const [mode, setMode] = useState<WorkflowMode>('create');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [targetSchema, setTargetSchema] = useState('');
  const [notes, setNotes] = useState('');
  const [createDbUser, setCreateDbUser] = useState(false);
  const [dbUsername, setDbUsername] = useState('');
  const [dbPassword, setDbPassword] = useState('');
  const [dbConnectionUrl, setDbConnectionUrl] = useState('');

  // Live backend workspace drawers & connections
  const [connections, setConnections] = useState<DatabaseConnectionSummary[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState('');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalReason, setAuthModalReason] = useState<string | null>(null);
  const [pendingAnalyzeAfterAuth, setPendingAnalyzeAfterAuth] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Workflow execution state
  const [view, setView] = useState<WorkflowViewState>({ kind: 'upload' });
  const [liveLogs, setLiveLogs] = useState<AgentStepLog[]>([]);
  const [clarificationSkipped, setClarificationSkipped] = useState(false);

  const loadUserConnections = useCallback(async () => {
    if (!isLiveBackend || !user) {
      setConnections([]);
      return;
    }
    try {
      const list = await saasApi.listConnections();
      setConnections(list);
      setSelectedConnectionId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        const def = list.find((c) => c.is_default) ?? list[0];
        return def?.id ?? '';
      });
    } catch {
      // Ignore transient connection fetch errors
    }
  }, [isLiveBackend, user]);

  useEffect(() => {
    void loadUserConnections();
  }, [loadUserConnections]);

  // Revoke object URLs created via URL.createObjectURL when replaced or unmounted
  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileSelect = (nextFile: File | null, nextPreviewUrl: string | null) => {
    if (previewUrl && previewUrl.startsWith('blob:') && previewUrl !== nextPreviewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setFile(nextFile);
    setPreviewUrl(nextPreviewUrl);
  };

  const handleReset = () => {
    handleFileSelect(null, null);
    setTargetSchema('');
    setNotes('');
    setCreateDbUser(false);
    setDbUsername('');
    setDbPassword('');
    setDbConnectionUrl('');
    setLiveLogs([]);
    setClarificationSkipped(false);
    setView({ kind: 'upload' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyWorkflowResponse = (
    res: WorkflowResponse,
    cameFromInitialUpload: boolean,
  ) => {
    if (res.logs && res.logs.length > 0) {
      setLiveLogs(res.logs);
    }

    if (res.status === 'needs_clarification') {
      setClarificationSkipped(false);
      setView({ kind: 'clarification', data: res });
    } else if (res.status === 'needs_approval') {
      if (cameFromInitialUpload) {
        setClarificationSkipped(true);
      }
      setView({ kind: 'approval', data: res });
    } else if (res.status === 'completed') {
      setView({ kind: 'completed', data: res });
    } else {
      if (res.requiresAuth) {
        setAuthModalReason('Please sign in to run live AI diagram extraction and save results.');
        setAuthModalOpen(true);
      } else if (res.requiresConnection) {
        setConnectionsOpen(true);
      }
      setView({ kind: 'error', data: res });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const runAnalyze = useCallback(async () => {
    if (!file) return;
    setLiveLogs([]);
    setClarificationSkipped(false);
    setView({
      kind: 'progress',
      stage: 'extracting',
      phaseLabel:
        aiConfig.mode !== 'server'
          ? `Analyzing ER Diagram (${aiConfig.vision_model})`
          : isLiveBackend && aiInfo
          ? `Analyzing ER Diagram (${aiInfo.vision_model})`
          : 'Analyzing ER Diagram',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const response = await analyzeDiagram(
        {
          file,
          mode,
          target_schema: targetSchema.trim() || undefined,
          notes: notes.trim() || undefined,
          connection_id: selectedConnectionId || undefined,
          db_connection_url: dbConnectionUrl.trim() || undefined,
          create_db_user: createDbUser || undefined,
          db_username: createDbUser ? dbUsername.trim() || undefined : undefined,
          db_password: createDbUser ? dbPassword || undefined : undefined,
          ai_config: aiConfig,
        },
        ({ stage, log }) => {
          setView((prev) =>
            prev.kind === 'progress' ? { ...prev, stage } : prev,
          );
          if (log) {
            setLiveLogs((prev) => [...prev, log]);
          }
        },
      );
      applyWorkflowResponse(response, true);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unexpected network error while contacting the workflow service.';
      setView({
        kind: 'error',
        data: {
          status: 'error',
          message,
          logs: [
            ...liveLogs,
            {
              step: 'Network Error',
              tool: 'fetch',
              message,
              timestamp: new Date().toISOString(),
            },
          ],
        },
      });
    }
  }, [
    aiConfig,
    aiInfo,
    createDbUser,
    dbConnectionUrl,
    dbPassword,
    dbUsername,
    file,
    isLiveBackend,
    liveLogs,
    mode,
    notes,
    selectedConnectionId,
    targetSchema,
  ]);

  const handleAnalyze = async () => {
    if (!file) return;
    if (needsUserAiKey) {
      setPendingAnalyzeAfterAI(true);
      setAiModalPreferredTab('byok');
      setAiModalPrompt(
        'No server AI key is configured. Add your own Gemini / Claude / OpenAI key (BYOK) or connect your local Ollama endpoint to continue.',
      );
      setAiModalOpen(true);
      return;
    }
    if (
      isLiveBackend &&
      aiInfo.orchestrator_mode === 'direct' &&
      !authLoading &&
      !user
    ) {
      setPendingAnalyzeAfterAuth(true);
      setAuthModalReason('Sign in or create an account to analyze your diagram and execute PostgreSQL DDL.');
      setAuthModalOpen(true);
      return;
    }
    await runAnalyze();
  };

  useEffect(() => {
    if (pendingAnalyzeAfterAuth && user) {
      setPendingAnalyzeAfterAuth(false);
      void runAnalyze();
    }
  }, [pendingAnalyzeAfterAuth, user, runAnalyze]);

  useEffect(() => {
    if (pendingAnalyzeAfterAI && !needsUserAiKey && !aiModalOpen) {
      setPendingAnalyzeAfterAI(false);
      void handleAnalyze();
    }
  }, [pendingAnalyzeAfterAI, needsUserAiKey, aiModalOpen]);

  const handleSubmitClarifications = async (answers: Record<string, string>) => {
    if (view.kind !== 'clarification') return;
    const { job_id, resume_url } = view.data;

    setView({
      kind: 'progress',
      stage: 'compiling',
      phaseLabel: 'Compiling PostgreSQL DDL',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const response = await resumeWorkflow(
        resume_url,
        { job_id, answers, ai_config: aiConfig },
        ({ stage, log }) => {
          setView((prev) =>
            prev.kind === 'progress' ? { ...prev, stage } : prev,
          );
          if (log) {
            setLiveLogs((prev) => [...prev, log]);
          }
        },
      );
      applyWorkflowResponse(response, false);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to submit clarifications to the agent workflow.';
      setView({
        kind: 'error',
        data: {
          status: 'error',
          message,
          logs: liveLogs,
        },
      });
    }
  };

  const handleApproveExecution = async () => {
    if (view.kind !== 'approval') return;
    const { job_id, resume_url } = view.data;

    setView({
      kind: 'progress',
      stage: 'executing',
      phaseLabel: 'Executing & Verifying in PostgreSQL',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const response = await resumeWorkflow(
        resume_url,
        { approved: true, job_id },
        ({ stage, log }) => {
          setView((prev) =>
            prev.kind === 'progress' ? { ...prev, stage } : prev,
          );
          if (log) {
            setLiveLogs((prev) => [...prev, log]);
          }
        },
      );
      applyWorkflowResponse(response, false);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to execute approved SQL in PostgreSQL.';
      setView({
        kind: 'error',
        data: {
          status: 'error',
          message,
          logs: liveLogs,
        },
      });
    }
  };

  const handleRecompileErModel = async (erModel: ERModelPayload) => {
    if (view.kind !== 'approval' || !view.data.project_id) return;
    const { preview, detail } = await recompileDirectPreview(
      view.data.project_id,
      erModel,
      view.data.target_schema,
      view.data.connection_id,
    );
    setView({
      kind: 'approval',
      data: {
        ...view.data,
        resume_url: `direct://project/${encodeURIComponent(detail.project.id)}/approve/${encodeURIComponent(preview.preview_id)}/${encodeURIComponent(preview.sql_sha256)}`,
        er_summary: mapERModelToSummary(erModel),
        er_model: erModel,
        sql_preview: preview.sql,
        preview_id: preview.preview_id,
        sql_sha256: preview.sql_sha256,
        warnings: preview.warnings,
      },
    });
  };

  const handleOpenHistoryProject = (detail: ProjectDetailData) => {
    const resumed = resumeProjectFromHistory(detail);
    if (!resumed) {
      setTargetSchema(detail.project.target_schema);
      setMode(detail.project.mode === 'update' ? 'update' : 'create');
      if (detail.project.connection_id) {
        setSelectedConnectionId(detail.project.connection_id);
      }
      setView({ kind: 'upload' });
      return;
    }
    if (resumed.status === 'needs_clarification') {
      setPreviewUrl(saasApi.getProjectDiagramUrl(detail.project.id));
    }
    applyWorkflowResponse(resumed, false);
  };

  const currentStep: WizardStep = (() => {
    switch (view.kind) {
      case 'upload':
        return 1;
      case 'progress':
        return 2;
      case 'clarification':
        return 3;
      case 'approval':
        return 4;
      case 'completed':
        return 5;
      case 'error':
        return 2;
    }
  })();

  const canReset = view.kind !== 'upload' || file !== null;

  return (
    <div className="min-h-screen flex flex-col bg-[#080A0C] text-[#E9EEEF] vacua-atmosphere">
      <TopHeader
        currentStep={currentStep}
        clarificationSkipped={clarificationSkipped}
        hasError={view.kind === 'error'}
        canReset={canReset}
        onReset={handleReset}
        isLiveBackend={isLiveBackend}
        user={user}
        aiInfo={aiInfo}
        aiConfig={aiConfig}
        onOpenAIModal={() => setAiModalOpen(true)}
        onOpenAuth={() => {
          setAuthModalReason(null);
          setAuthModalOpen(true);
        }}
        onOpenConnections={() => setConnectionsOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 lg:px-8">
        {view.kind === 'upload' && (
          <Step1Upload
            mode={mode}
            onModeChange={setMode}
            file={file}
            previewUrl={previewUrl}
            onFileSelect={handleFileSelect}
            targetSchema={targetSchema}
            onTargetSchemaChange={setTargetSchema}
            notes={notes}
            onNotesChange={setNotes}
            createDbUser={createDbUser}
            onCreateDbUserChange={setCreateDbUser}
            dbUsername={dbUsername}
            onDbUsernameChange={setDbUsername}
            dbPassword={dbPassword}
            onDbPasswordChange={setDbPassword}
            dbConnectionUrl={dbConnectionUrl}
            onDbConnectionUrlChange={setDbConnectionUrl}
            isLiveBackend={isLiveBackend}
            isAuthenticated={Boolean(user)}
            connections={connections}
            selectedConnectionId={selectedConnectionId}
            onSelectConnectionId={setSelectedConnectionId}
            onOpenConnections={() => setConnectionsOpen(true)}
            aiConfig={aiConfig}
            needsUserAiKey={needsUserAiKey}
            serverAiLabel={
              isLiveBackend
                ? `${aiInfo.vision_provider} · ${aiInfo.vision_model}`
                : 'Mock Demo (click to set Local Qwen / BYOK)'
            }
            onOpenAIModal={() => {
              setAiModalPrompt(null);
              setAiModalPreferredTab(null);
              setAiModalOpen(true);
            }}
            onSubmit={handleAnalyze}
          />
        )}

        {view.kind === 'progress' && (
          <Step2Progress
            activeStage={view.stage}
            phaseLabel={view.phaseLabel}
            logs={liveLogs}
            diagramName={file?.name}
          />
        )}

        {view.kind === 'clarification' && (
          <Step3Clarification
            previewUrl={previewUrl}
            fileName={file?.name}
            questions={view.data.questions}
            logs={view.data.logs}
            onSubmitClarifications={handleSubmitClarifications}
          />
        )}

        {view.kind === 'approval' && (
          <Step4Approval
            data={view.data}
            onApprove={handleApproveExecution}
            onCancel={handleReset}
            onRecompileErModel={
              view.data.project_id ? handleRecompileErModel : undefined
            }
          />
        )}

        {view.kind === 'completed' && (
          <Step5Results data={view.data} onRunAnother={handleReset} />
        )}

        {view.kind === 'error' && (
          <ErrorView
            message={view.data.message}
            logs={view.data.logs}
            onRetry={() => {
              if (file) {
                void runAnalyze();
              } else {
                setView({ kind: 'upload' });
              }
            }}
            onStartOver={handleReset}
          />
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        reasonMessage={authModalReason}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthModalReason(null);
          setPendingAnalyzeAfterAuth(false);
        }}
        onAuthenticated={() => {
          void loadUserConnections();
        }}
      />

      <ConnectionsDrawer
        open={connectionsOpen}
        selectedConnectionId={selectedConnectionId}
        onSelectConnection={setSelectedConnectionId}
        onConnectionsUpdated={setConnections}
        onClose={() => setConnectionsOpen(false)}
      />

      <HistoryDrawer
        open={historyOpen}
        onOpenProject={handleOpenHistoryProject}
        onClose={() => setHistoryOpen(false)}
      />

      <AIModelModal
        open={aiModalOpen}
        config={aiConfig}
        serverAiInfo={aiInfo}
        serverKeyConfigured={health?.ai_key_configured ?? true}
        isLiveBackend={isLiveBackend}
        promptReason={aiModalPrompt}
        preferredTab={aiModalPreferredTab}
        onSave={(nextConfig) => {
          setAiConfig(nextConfig);
          setAiModalPrompt(null);
          setAiModalPreferredTab(null);
          try {
            if (nextConfig.persist_in_session) {
              sessionStorage.setItem(AI_SESSION_STORAGE_KEY, JSON.stringify(nextConfig));
            } else {
              const sanitized: AIModelConfig = {
                ...nextConfig,
                api_key: '',
                reasoning_api_key: '',
              };
              sessionStorage.setItem(AI_SESSION_STORAGE_KEY, JSON.stringify(sanitized));
            }
          } catch {
            // Ignore storage errors
          }
        }}
        onClose={() => {
          setAiModalOpen(false);
          setAiModalPrompt(null);
          setAiModalPreferredTab(null);
          setPendingAnalyzeAfterAI(false);
        }}
      />
    </div>
  );
}
