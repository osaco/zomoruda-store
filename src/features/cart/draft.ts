let memoryDraft: string | undefined;

export function cartDraftId() {
  try {
    const saved = localStorage.getItem("zm.cart.draft");
    if (saved) return saved;
    memoryDraft ??= crypto.randomUUID();
    localStorage.setItem("zm.cart.draft", memoryDraft);
  } catch { memoryDraft ??= crypto.randomUUID(); }
  return memoryDraft;
}

export function finishCartDraft() {
  memoryDraft = undefined;
  try { localStorage.removeItem("zm.cart.draft"); } catch { /* Storage may be disabled. */ }
}
