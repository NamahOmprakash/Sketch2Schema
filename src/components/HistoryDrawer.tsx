import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Clock,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';
import type { ProjectDetailData, ProjectSummary } from '../types/saas';

type HistoryDrawerProps = {
  open: boolean;
  onOpenProject: (detail: ProjectDetailData) => void;
  onClose: () => void;
};

export function HistoryDrawer({
  open,
  onOpenProject,
  onClose,
}: HistoryDrawerProps) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await saasApi.listProjects();
      setProjects(list);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load project history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadProjects();
    }
  }, [open]);

  if (!open) return null;

  const handleOpen = async (id: string) => {
    setOpeningId(id);
    setError(null);
    try {
      const detail = await saasApi.getProjectDetail(id);
      onOpenProject(detail);
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not open project.');
    } finally {
      setOpeningId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await saasApi.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete project.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vacua-history-title"
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-white/[0.1] bg-[#0D1115] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#78E3F5]/35 bg-[#78E3F5]/10 text-[#78E3F5]">
              <Clock className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 id="vacua-history-title" className="text-sm font-semibold text-[#E9EEEF]">
                Project &amp; Execution History
              </h2>
              <p className="font-mono text-[11px] text-[#8896A0]">
                Reopen verified schemas, previews, or pending clarifications
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history drawer"
            className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.06] hover:text-[#E9EEEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#8896A0]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading execution history...</span>
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-[2px] border border-white/[0.08] bg-[#080A0C] p-6 text-center text-xs text-[#8896A0]">
              No saved projects yet. Upload an ER diagram to run your first workflow.
            </div>
          ) : (
            <ul className="space-y-3">
              {projects.map((proj) => (
                <li
                  key={proj.id}
                  className="rounded-[2px] border border-white/[0.08] bg-[#080A0C] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#E9EEEF] truncate">
                        {proj.name}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#8896A0] truncate">
                        schema: <span className="text-[#78E3F5]">{proj.target_schema}</span>
                        {proj.connection_name ? ` · ${proj.connection_name}` : ''}
                      </p>
                    </div>
                    <span
                      className={`rounded-[2px] border px-2 py-0.5 font-mono text-[10px] ${
                        proj.execution_status === 'completed'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
                          : 'border-white/[0.12] bg-[#0D1115] text-[#C8D2D8]'
                      }`}
                    >
                      {proj.status}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                    <span className="font-mono text-[11px] text-[#6E7C86]">
                      {new Date(proj.updated_at).toLocaleString()}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpen(proj.id)}
                        disabled={openingId === proj.id}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-[#78E3F5]/40 bg-[#78E3F5]/10 px-2.5 py-1 font-mono text-[11px] text-[#78E3F5] hover:bg-[#78E3F5]/20"
                      >
                        {openingId === proj.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ArrowUpRight className="h-3 w-3" />
                        )}
                        <span>Open</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(proj.id)}
                        aria-label={`Delete project ${proj.name}`}
                        className="rounded-[2px] border border-white/[0.1] p-1 text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
