import { loadSet } from "../data/sets";
import { buildExport, exportFilename } from "../player/feedback";
import { uniqueSetIds } from "../player/review";
import { listSessions, loadCorrections, saveSession } from "../player/store";

/** Downloads `data` as a pretty-printed JSON file. */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads the feedback of every stored session, then marks them exported. False if a mark was not saved. */
export function exportAllFeedback(): boolean {
  const all = listSessions();
  const setList = uniqueSetIds(all).flatMap((id) => loadSet(id) ?? []);
  const now = Date.now();
  downloadJson(exportFilename(new Date(now)), buildExport(all, setList, loadCorrections(), now));
  return all.map((s) => ({ ...s, exportedAt: now })).filter((s) => !saveSession(s)).length === 0;
}
