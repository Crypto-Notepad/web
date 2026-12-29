const slop = 10;
const duration = 160;

/**
 * Calls the action when the user swipes to the right. The element follows the finger.
 * `getTarget` returns the element that can be moved now, or null
 */
export function onSwipeRight(area: HTMLElement, getTarget: () => { element: HTMLElement; action: () => void } | null): void {
    let start: { x: number; y: number; time: number } | null = null;
    let target: ReturnType<typeof getTarget> = null;
    let moved = 0;

    /** Moves the element to its place or out of the screen, and then removes everything that was added */
    async function finish(isDone: boolean): Promise<void> {
        const { element, action } = target!;
        const from = moved;
        start = target = null;
        moved = 0;
        const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration;
        await element.animate({ transform: [`translateX(${from}px)`, `translateX(${isDone ? '100%' : 0})`] }, { duration: time, easing: 'ease-out' }).finished.catch(() => undefined);
        element.style.transform = '';
        area.classList.remove('swiped');
        if (isDone) {
            action();
        }
    }

    area.addEventListener('touchstart', ({ touches }) => {
        if (target) {
            void finish(false); // the second finger
        } else {
            start = touches.length === 1 && !area.classList.contains('swiped') ? { x: touches[0]!.clientX, y: touches[0]!.clientY, time: Date.now() } : null;
        }
    }, { passive: true });
    area.addEventListener('touchmove', (event) => {
        if (!start) {
            return;
        }
        const x = event.touches[0]!.clientX - start.x;
        const y = event.touches[0]!.clientY - start.y;
        if (!target) {
            if (Math.hypot(x, y) < slop) {
                return;
            }
            target = x > Math.abs(y) * 1.5 && event.cancelable ? getTarget() : null;
            if (!target) {
                start = null; // the page is scrolled
                return;
            }
            area.classList.add('swiped');
        }
        event.preventDefault();
        moved = Math.max(0, x);
        target.element.style.transform = `translateX(${moved}px)`;
    }, { passive: false });
    area.addEventListener('touchend', () => {
        if (start && target) {
            const isFast = moved > 40 && moved / (Date.now() - start.time) > 0.4;
            void finish(isFast || moved > area.offsetWidth / 3);
        }
    });
    area.addEventListener('touchcancel', () => target && void finish(false));
}
