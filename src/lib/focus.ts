/**
 * Moves focus to the first control marked invalid, so a person who submits a form with a problem
 * lands on the thing to fix, not back on the button they pressed. Returns whether it found one.
 */
export function focusFirstInvalid(root: ParentNode = document): boolean {
  const target = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!target) return false;
  target.focus();
  target.scrollIntoView?.({ block: "center", behavior: "auto" });
  return true;
}

/**
 * Like focusFirstInvalid, for forms whose errors arrive a render or two after the click (react-hook-form
 * validates asynchronously). Tries on each frame for about a third of a second, then gives up.
 */
export function focusFirstInvalidSoon(root: ParentNode = document, frames = 20): () => void {
  let handle = 0;
  let left = frames;
  const attempt = () => {
    if (focusFirstInvalid(root) || left-- <= 0) return;
    handle = requestAnimationFrame(attempt);
  };
  handle = requestAnimationFrame(attempt);
  return () => cancelAnimationFrame(handle);
}
