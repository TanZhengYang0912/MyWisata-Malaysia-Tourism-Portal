'use client';

import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface HorizontalSliderStyle {
  left: number;
  width: number;
  ready: boolean;
  animate: boolean;
}

/**
 * Tracks an active tab/button horizontally inside a relative container so an
 * ink bar glides smoothly across options instead of snapping.
 *
 * Returns `ready: false` during SSR or zero-layout JSDOM renders so callers
 * can keep a static fallback indicator with zero hydration flicker.
 */
export function useHorizontalSlider(
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: ReadonlyArray<unknown> = [],
): HorizontalSliderStyle {
  const [state, setState] = useState<HorizontalSliderStyle>({
    left: 0,
    width: 0,
    ready: false,
    animate: false,
  });

  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof container.querySelector !== 'function') return;

    const measure = () => {
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (!activeEl) {
        setState((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }

      const width = activeEl.offsetWidth;
      if (!width || width <= 0) return;

      // Use offsetLeft when activeEl's offsetParent is container; otherwise fall
      // back to bounding-rect delta + scrollLeft so nested wrappers still align.
      const left =
        activeEl.offsetParent === container
          ? activeEl.offsetLeft
          : typeof activeEl.getBoundingClientRect === 'function' && typeof container.getBoundingClientRect === 'function'
            ? activeEl.getBoundingClientRect().left - container.getBoundingClientRect().left + container.scrollLeft
            : activeEl.offsetLeft;

      setState((prev) => {
        if (prev.ready && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.width - width) < 0.5) {
          return prev;
        }
        return {
          left,
          width,
          ready: true,
          animate: prev.ready,
        };
      });
    };

    measure();

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (resizeObserver) {
      resizeObserver.observe(container);
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (activeEl) resizeObserver.observe(activeEl);
    }

    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(measure)
        : null;
    if (mutationObserver) {
      mutationObserver.observe(container, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-state', 'aria-pressed', 'aria-selected', 'aria-current'],
      });
    }

    window.addEventListener('resize', measure);
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [containerRef, activeSelector, ...deps]);

  return state;
}

export interface VerticalSliderStyle {
  top: number;
  height: number;
  left: number;
  width: number;
  ready: boolean;
  animate: boolean;
}

/**
 * Tracks an active nav link vertically inside a scrollable sidebar `<nav>`
 * so the active highlight pill glides cleanly between routes.
 */
export function useVerticalSlider(
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: ReadonlyArray<unknown> = [],
): VerticalSliderStyle {
  const [state, setState] = useState<VerticalSliderStyle>({
    top: 0,
    height: 0,
    left: 0,
    width: 0,
    ready: false,
    animate: false,
  });

  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof container.querySelector !== 'function' || typeof container.getBoundingClientRect !== 'function') return;

    const measure = () => {
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (!activeEl || typeof activeEl.getBoundingClientRect !== 'function') {
        setState((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }

      const elRect = activeEl.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      if (elRect.height <= 0 || elRect.width <= 0) return;

      const top = elRect.top - containerRect.top + container.scrollTop;
      const left = elRect.left - containerRect.left + container.scrollLeft;
      const height = elRect.height;
      const width = elRect.width;

      setState((prev) => {
        if (
          prev.ready &&
          Math.abs(prev.top - top) < 0.5 &&
          Math.abs(prev.height - height) < 0.5 &&
          Math.abs(prev.left - left) < 0.5 &&
          Math.abs(prev.width - width) < 0.5
        ) {
          return prev;
        }
        return {
          top,
          height,
          left,
          width,
          ready: true,
          animate: prev.ready,
        };
      });
    };

    measure();

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (resizeObserver) {
      resizeObserver.observe(container);
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (activeEl) resizeObserver.observe(activeEl);
    }

    window.addEventListener('resize', measure);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [containerRef, activeSelector, ...deps]);

  return state;
}
