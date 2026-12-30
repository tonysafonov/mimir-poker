/** @jsxRuntime classic */
import * as React from 'react';
import { Copy } from 'lucide-react';
import type { Guide } from './guide';

export function Prompt({ t, children }: { t: Guide['t']; children: string }) {
  return <div className="mcp-prompt" data-prompt="">
    <div className="mcp-toolbar">
      <button type="button" className="mcp-copy" hidden data-copy-prompt="">
        <Copy size={15} aria-hidden />{t('Copy prompt', 'Скопировать запрос')}
      </button>
      <span role="status" />
    </div>
    <div data-prompt-text="">{children}</div>
  </div>;
}
