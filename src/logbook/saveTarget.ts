export function adifSaveDefaultPath(openPath: string | null): string {
  if (openPath === null) return "logbook_edited.adi";
  return openPath;
}

export function adifSaveSuccess(input: {
  openPath: string | null;
  recent: readonly string[];
  chosenPath: string;
  fromDialog: boolean;
}): { openPath: string; recent: readonly string[] } {
  if (!input.fromDialog || input.openPath === input.chosenPath) {
    return { openPath: input.openPath ?? input.chosenPath, recent: input.recent };
  }
  return {
    openPath: input.chosenPath,
    recent: [input.chosenPath, ...input.recent.filter((path) => path !== input.chosenPath)].slice(0, 8),
  };
}
