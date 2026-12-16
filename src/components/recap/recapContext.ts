/**
 * Creates the recap's AudioContext. Kept apart from the player so the summary
 * screen can call it inside the click (Safari only allows sound to start from
 * a user gesture) without pulling the whole recap into the main bundle.
 */
export function createRecapAudioContext(): AudioContext | null {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new Ctx();
    void ac.resume();
    return ac;
  } catch {
    return null;
  }
}
