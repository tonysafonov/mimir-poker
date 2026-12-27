import { Fragment, type ReactNode } from 'react';
import { t } from '.';

/**
 * `t` for a sentence with an element inside: `tx('Open {link} to start', { link: <a>…</a> })`.
 * The sentence stays whole in the dictionary, so a translation can move the element.
 */
export function tx(text: string, parts: Record<string, ReactNode>): ReactNode {
  return t(text).split(/(\{\w+\})/).map((piece, i) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1];
    return <Fragment key={i}>{name && name in parts ? parts[name] : piece}</Fragment>;
  });
}
