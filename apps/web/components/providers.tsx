'use client';

import { App, ConfigProvider, unstableSetRender } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { getGmAntdTheme } from '../lib/design-tokens';
import { UxFeedbackProvider } from './crud/ux-feedback';
import { ThemeProvider, useTheme } from './theme-provider';

type ContainerWithRoot = (Element | DocumentFragment) & {
  _reactRoot?: ReturnType<typeof createRoot>;
};

unstableSetRender((node, container) => {
  const host = container as ContainerWithRoot;
  host._reactRoot ??= createRoot(container);
  const root = host._reactRoot;
  root.render(node);
  return async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    root.unmount();
    delete host._reactRoot;
  };
});

function ThemedAntdProviders({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();
  return (
    <ConfigProvider
      locale={zhCN}
      theme={getGmAntdTheme(resolvedTheme)}
      button={{ autoInsertSpace: false }}
    >
      <App message={{ top: 64 }}>
        <UxFeedbackProvider>{children}</UxFeedbackProvider>
      </App>
    </ConfigProvider>
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <ThemedAntdProviders>{children}</ThemedAntdProviders>
    </ThemeProvider>
  );
}
