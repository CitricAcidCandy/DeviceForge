/** Host-only opt-in. The element is the content boundary, never a trigger.
 * Implementations may reveal UI, never submit, select data, or grant access.
 * Return false when the current state does not allow presentation. */
export interface ContainerPresenter {
  readonly kind: 'tab' | 'accordion' | 'menu' | 'drawer' | 'popover' | 'panel';
  isOpen(): boolean;
  present(signal: AbortSignal): boolean | void | Promise<boolean | void>;
}

const panels = new WeakMap<HTMLElement, ContainerPresenter>();
const counts = new WeakMap<Document, number>();
export function hasContainerPresenters(document: Document) {
  return !!counts.get(document);
}
export function registerContainerPresenter(element: HTMLElement, presenter: ContainerPresenter) {
  if (panels.has(element)) throw new Error('容器已关联呈现者');
  const document = element.ownerDocument;
  counts.set(document, (counts.get(document) ?? 0) + 1);
  panels.set(element, presenter);
  return () => {
    if (panels.get(element) !== presenter) return;
    panels.delete(element);
    counts.set(document, (counts.get(document) ?? 1) - 1);
  };
}

export function containerPresenter(element: HTMLElement) {
  return panels.get(element);
}
