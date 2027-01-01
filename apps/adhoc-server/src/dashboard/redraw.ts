/** Drawing over what's there, changing only what differs, so what the user is doing with it outlives a redraw each second. */

/** Draws over an element's content: selected text and the pointer's hint stay, unless something came or went beside them. */
export function drawOver(box: HTMLElement, html: string): void {
  const was = Array.from(box.childNodes || []);
  const made = document.createElement("template");
  made.innerHTML = html;
  const now = was.length ? Array.from(made.content.childNodes) : [];
  if (!was.length || was.length !== now.length) {
    box.innerHTML = html;
    return;
  }
  was.forEach((n, i) => {
    change(n, now[i]!);
  });
}

/**
 * Draws a table over the one that's there, changing only what differs: a press, the keyboard's place and
 * selected text outlive the redraw each second. Its rows are told apart by their data-key.
 */
export function drawRows(box: HTMLElement, html: string): void {
  const was = box.querySelector("tbody");
  if (!was) {
    box.innerHTML = html;
    return;
  }
  const made = document.createElement("template");
  made.innerHTML = html;
  const now = made.content.querySelector("tbody");
  // Nobody left, the skeleton, or other columns: all of it anew.
  function shell(body: Element): string {
    return (
      (body.parentNode!.cloneNode(false) as Element).outerHTML +
      body.previousElementSibling!.innerHTML
    );
  }
  if (!now || shell(was) !== shell(now)) {
    box.innerHTML = html;
    return;
  }
  const rows: Record<string, HTMLElement> = {};
  const kept: Record<string, boolean> = {};
  const rowsOf = (body: Element) => Array.from(body.children) as HTMLElement[];
  rowsOf(now).forEach((tr) => {
    kept[tr.dataset.key!] = true;
  });
  rowsOf(was).forEach((tr) => {
    if (kept[tr.dataset.key!]) rows[tr.dataset.key!] = tr;
    else tr.remove();
  });
  rowsOf(now).forEach((tr, i) => {
    const old = rows[tr.dataset.key!];
    const there = was.children[i] || null;
    if (!old) was.insertBefore(tr, there);
    else {
      if (old !== there) was.insertBefore(old, there);
      change(old, tr);
    }
  });
}

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

/** Makes one node like another, as deep as they have the same shape. */
function change(was: ChildNode, now: ChildNode): void {
  if (was.isEqualNode(now)) return;
  if (was.nodeName !== now.nodeName) {
    was.replaceWith(now);
    return;
  }
  if (!isElement(was) || !isElement(now)) {
    (was as CharacterData).data = (now as CharacterData).data;
    return;
  }
  Array.from(was.attributes).forEach((a) => {
    if (!now.hasAttribute(a.name)) was.removeAttribute(a.name);
  });
  Array.from(now.attributes).forEach((a) => {
    if (was.getAttribute(a.name) !== a.value) was.setAttribute(a.name, a.value);
  });
  const next = Array.from(now.childNodes);
  if (was.childNodes.length !== next.length) {
    // Itself it stays, with the keyboard's place if it has it.
    was.textContent = "";
    next.forEach((n) => was.appendChild(n));
    return;
  }
  Array.from(was.childNodes).forEach((n, i) => {
    change(n, next[i]!);
  });
}
