// Where words stand on the screen, so that the toolbar keeps off them.
import type { Box } from '@canvas/design';

/** The lines of words in a widget, where they will be once it has slid to `at`. What it cuts off is left out. */
export function wordsIn(widget: Element, at: Box): Box[] {
  const now = widget.getBoundingClientRect();
  const [dx, dy] = [at.left - now.left, at.top - now.top];
  const boxes: Box[] = [];
  const range = document.createRange();
  const texts = document.createTreeWalker(widget, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    if (!texts.currentNode.textContent?.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    for (const line of range.getClientRects()) {
      const box = {
        left: Math.max(line.left + dx, at.left),
        top: Math.max(line.top + dy, at.top),
        right: Math.min(line.right + dx, at.right),
        bottom: Math.min(line.bottom + dy, at.bottom),
      };
      if (box.left < box.right && box.top < box.bottom) boxes.push(box);
    }
  }
  return boxes;
}
