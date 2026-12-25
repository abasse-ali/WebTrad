import type { ComponentProps, CSSProperties } from 'react';

/** A slider, its track filled up to the handle (Safari has nothing to style that part with: `--at` tells the style sheet where it is). */
export function Range({ style, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const at = max > min ? (Number(props.value ?? min) - min) / (max - min) : 0;
  return <input {...props} type="range" style={{ ...style, '--at': Math.min(1, Math.max(0, at)) } as CSSProperties} />;
}
