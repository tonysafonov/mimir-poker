/**
 * The Field's lazy block (components/opponents/LazyBlock.tsx): its placeholder is announced.
 * Run: cd frontend && npx tsx --test tests/lazy-block.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import LazyBlock from '../src/components/opponents/LazyBlock';

// The test runner compiles JSX to React.createElement (the app's build uses the automatic runtime)
(globalThis as { React?: typeof React }).React = React;

test('the placeholder is a busy status with the block\'s name, so its label is announced', () => {
  // As in a browser: the block waits for the observer (a server render never runs its effect)
  const g = globalThis as { IntersectionObserver?: unknown };
  const had = g.IntersectionObserver;
  g.IntersectionObserver = class {};
  try {
    const html = renderToStaticMarkup(React.createElement(LazyBlock, { label: 'Field map' }, 'body'));
    assert.match(html, /role="status"/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /aria-label="Field map"/);
    assert.doesNotMatch(html, /body/);
  } finally {
    g.IntersectionObserver = had;
  }
});
