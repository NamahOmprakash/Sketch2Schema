import { useEffect, useState } from 'react';
import { ErrorView } from './components/ErrorView';
import { Step1Upload } from './components/Step1Upload';
import { Step2Progress } from './components/Step2Progress';
import { Step3Clarification } from './components/Step3Clarification';
import { Step4Approval } from './components/Step4Approval';
import { Step5Results } from './components/Step5Results';
import { TopHeader } from './components/TopHeader';
import { analyzeDiagram, resumeWorkflow } from './services/api';
import type {
  AgentStepLog,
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

export default function App() {
  // Step 1 form state
  const [mode, setMode] = useState<WorkflowMode>('create');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [targetSchema, setTargetSchema] = useState('');
  const [notes, setNotes] = useState('');
  const [dbConnectionUrl, setDbConnectionUrl] = useState('');

  // Workflow execution state
  const [view, setView] = useState<WorkflowViewState>({ kind: 'upload' });
  const [liveLogs, setLiveLogs] = useState<AgentStepLog[]>([]);
  const [clarificationSkipped, setClarificationSkipped] = useState(false);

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
      setView({ kind: 'error', data: res });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAnalyze = async () => {
    if (!file) return;
    setLiveLogs([]);
    setClarificationSkipped(false);
    setView({
      kind: 'progress',
      stage: 'extracting',
      phaseLabel: 'Analyzing ER Diagram',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const response = await analyzeDiagram(
        {
          file,
          mode,
          target_schema: targetSchema.trim() || undefined,
          notes: notes.trim() || undefined,
          db_connection_url: dbConnectionUrl.trim() || undefined,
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
          : 'Unexpected network error while contacting the workflow webhook.';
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
  };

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
        { job_id, answers },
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
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopHeader
        currentStep={currentStep}
        clarificationSkipped={clarificationSkipped}
        hasError={view.kind === 'error'}
        canReset={canReset}
        onReset={handleReset}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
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
            dbConnectionUrl={dbConnectionUrl}
            onDbConnectionUrlChange={setDbConnectionUrl}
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
                void handleAnalyze();
              } else {
                setView({ kind: 'upload' });
              }
            }}
            onStartOver={handleReset}
          />
        )}
      </main>
    </div>
  );
}
