import { onMounted, onBeforeUnmount } from 'vue';

// Pointer events keep the same drag behavior for a mouse, pen and touch screen.
// Only a preview marker moves in the DOM; Vue owns the actual list order.
export function useWorkspaceDrag({ root, canDrag, onDrop }) {
  let drag = null,
    marker = null,
    frame = null;
  function clearMarker() {
    if (marker)
      marker.classList.remove(
        'ws-drop-before',
        'ws-drop-after',
        'ws-drop-into',
      );
    marker = null;
  }
  function targetAt(x, y) {
    const element = document.elementFromPoint(x, y);
    if (!element || !root.value?.contains(element)) return null;
    const group = element.closest('.ws-node-group');
    if (!group) return null;
    if (drag.kind === 'group') {
      if (group === drag.source) return null;
      const box = group.getBoundingClientRect();
      return {
        element: group,
        kind: 'group',
        id: group.dataset.groupId,
        after: y > box.y + box.height / 2,
      };
    }
    const node = element.closest('.ws-node[data-node-id]');
    if (node && node !== drag.source) {
      const box = node.getBoundingClientRect();
      return {
        element: node,
        kind: 'node',
        id: Number(node.dataset.nodeId),
        group: group.dataset.groupId,
        after: y > box.y + box.height / 2,
      };
    }
    if (node === drag.source) return null;
    return { element: group, kind: 'into', group: group.dataset.groupId };
  }
  function updateTarget() {
    if (!drag?.active) return;
    clearMarker();
    drag.target = targetAt(drag.x, drag.y);
    if (drag.target) {
      marker = drag.target.element;
      marker.classList.add(
        drag.target.kind === 'into'
          ? 'ws-drop-into'
          : drag.target.after
            ? 'ws-drop-after'
            : 'ws-drop-before',
      );
    }
  }
  function autoScroll() {
    if (!drag?.active) return;
    const top =
      document.querySelector('.app-header')?.getBoundingClientRect().bottom ||
      0;
    const edge = 70;
    let amount = 0;
    if (drag.y < top + edge)
      amount = -Math.ceil(
        16 * Math.min(1, Math.max(0, (top + edge - drag.y) / edge)),
      );
    if (drag.y > innerHeight - edge)
      amount = Math.ceil(
        16 * Math.min(1, (drag.y - innerHeight + edge) / edge),
      );
    if (amount) {
      window.scrollBy(0, amount);
      updateTarget();
    }
    frame = requestAnimationFrame(autoScroll);
  }
  function start(event) {
    if (event.button !== 0 || !canDrag()) return;
    const handle = event.target.closest('.node-grip, .group-grip');
    if (!handle || handle.disabled) return;
    const kind = handle.classList.contains('group-grip') ? 'group' : 'node';
    const source = handle.closest(
      kind === 'group' ? '.ws-node-group' : '.ws-node',
    );
    drag = {
      kind,
      source,
      handle,
      pointerId: event.pointerId,
      id:
        kind === 'group'
          ? Number(source.dataset.groupId)
          : Number(source.dataset.nodeId),
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
    };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function move(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (
      !drag.active &&
      Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > 6
    ) {
      drag.active = true;
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'ws-drag-preview';
      drag.ghost.textContent =
        drag.source.querySelector('strong')?.textContent || '移动';
      document.body.appendChild(drag.ghost);
      drag.source.classList.add('ws-drag-source');
      document.body.classList.add('ws-dragging');
      frame = requestAnimationFrame(autoScroll);
    }
    if (drag.active) {
      event.preventDefault();
      drag.ghost.style.transform = `translate(${Math.min(innerWidth - 150, Math.max(8, drag.x + 16))}px, ${drag.y + 15}px)`;
      updateTarget();
    }
  }
  function cleanup() {
    cancelAnimationFrame(frame);
    clearMarker();
    if (!drag) return;
    drag.ghost?.remove();
    drag.source.classList.remove('ws-drag-source');
    if (drag.handle.hasPointerCapture?.(drag.pointerId))
      drag.handle.releasePointerCapture(drag.pointerId);
    document.body.classList.remove('ws-dragging');
    drag = null;
  }
  function finish(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const result =
      drag.active && drag.target
        ? {
            kind: drag.kind,
            id: drag.id,
            target: { ...drag.target, element: undefined },
          }
        : null;
    cleanup();
    if (result && canDrag()) onDrop(result);
  }
  function cancel(event) {
    if (!event || event.type !== 'keydown' || event.key === 'Escape') cleanup();
  }
  function preventNative(event) {
    if (drag) event.preventDefault();
  }
  onMounted(() => {
    root.value.addEventListener('pointerdown', start);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', cancel);
    window.addEventListener('dragstart', preventNative);
  });
  onBeforeUnmount(() => {
    cleanup();
    root.value?.removeEventListener('pointerdown', start);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', cancel);
    window.removeEventListener('dragstart', preventNative);
  });
}
