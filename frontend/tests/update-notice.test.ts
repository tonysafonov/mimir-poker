import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import UpdateNotice, { ReleaseNotes } from '../src/components/shell/UpdateNotice';
import { RELEASES_URL } from '../src/lib/electron';

// The test runner uses React.createElement for JSX.
(globalThis as { React?: typeof React }).React = React;

test('release notes preserve line breaks and render markup as text', () => {
  const notes = '<h1>Changes</h1>\n<img src="https://example.test" onerror="alert(1)">\n[link](https://example.test)';
  const html = renderToStaticMarkup(React.createElement(ReleaseNotes, { notes }));
  assert.match(html, /&lt;h1&gt;Changes&lt;\/h1&gt;\n&lt;img/);
  assert.match(html, /\[link\]\(https:\/\/example.test\)/);
  assert.doesNotMatch(html, /<(img|a|h1)\b/);
});

test('the update action opens the project release page outside the app', () => {
  const html = renderToStaticMarkup(React.createElement(UpdateNotice, {
    update: {
      version: '0.2.0', releaseNotes: null, status: 'checked', dismissed: false, dismiss: () => {},
    },
  }));
  assert.ok(html.includes(`href="${RELEASES_URL}/tag/v0.2.0"`));
  assert.match(html, /target="_blank"/);
  assert.doesNotMatch(html, /Download|Restart/);
});
