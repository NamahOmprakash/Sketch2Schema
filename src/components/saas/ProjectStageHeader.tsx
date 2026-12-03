import { useEffect, useState } from 'react';
import { Check, Database, History } from 'lucide-react';
import * as saasApi from '../../services/saasApi';
import type { ProjectSummary } from '../../types/saas';
import { Link } from '../../utils/router';

export type ProjectStageKey = 'upload' | 'clarify' | 'er-review' | 'preview' | 'results';

export function useAuthenticatedDiagramUrl(projectId: string | undefined, enabled: boolean): string | null {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId || !enabled) {
      setObjectUrl(null);
      return;
    }
    let active = true;
    let localUrl: string | null = null;
    (async () => {
      try {
        const res = await fetch(saasApi.getProjectDiagramUrl(projectId), {
          credentials: 'include',
        });
        if (!res.ok) return;
        const blob = await res.blob();
        localUrl = URL.createObjectURL(blob);
        if (active) setObjectUrl(localUrl);
      } catch {
        // Leave null cleanly if no diagram uploaded
      }
    })();
    return () => {
      active = false;
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [projectId, enabled]);

  return objectUrl;
}

const STAGES: { key: ProjectStageKey; label: string }[] = [
  { key: 'upload', label: '1. Upload' },
  { key: 'clarify', label: '2. Clarify' },
  { key: 'er-review', label: '3. ER Review' },
  { key: 'preview', label: '4. Preview & Approve' },
  { key: 'results', label: '5. Results' },
];

export function ProjectStageHeader({
  project,
  activeStage,
}: {
  project: ProjectSummary;
  activeStage: ProjectStageKey;
}) {
  const activeIdx = STAGES.findIndex((s) => s.key === activeStage);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/dashboard" className="text-xs font-medium text-slate-500 hover:text-slate-800">
              Dashboard
            </Link>
            <span className="text-xs text-slate-300">/</span>
            <h1 className="text-lg font-bold text-slate-900">{project.name}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono">
            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-slate-700">
              <Database className="h-3 w-3" />
              {project.connection_name || 'No Connection Selected'}
              {project.target_database ? ` (${project.target_database})` : ''}
            </span>
            <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700">
              schema: {project.target_schema}
            </span>
          </div>
        </div>

        <Link
          to={`/projects/${project.id}/history`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <History className="h-3.5 w-3.5" />
          <span>Execution History</span>
        </Link>
      </div>

      <nav aria-label="Project workflow stages" className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
        {STAGES.map((stage, idx) => {
          const isCurrent = stage.key === activeStage;
          const isPast = idx < activeIdx;
          return (
            <Link
              key={stage.key}
              to={`/projects/${project.id}/${stage.key}`}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                isCurrent
                  ? 'bg-slate-900 text-white'
                  : isPast
                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {isPast && <Check className="h-3 w-3" />}
              <span>{stage.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
