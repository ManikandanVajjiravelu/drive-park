import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { type ReactNode } from "react";

import appCss from "../styles.css?url";
import { Toaster } from "sonner";
import { ThemeProvider } from "../components/ThemeProvider";
import { ThemeMetaColor } from "../components/ThemeToggle";

import { RouteError, RouteNotFound } from "../components/RouteError";
import { buildRootHead } from "@/lib/seo-meta";

const NotFoundComponent = () => (
  <div className="min-h-screen">
    <RouteNotFound />
  </div>
);
const ErrorComponent = (props: { error: unknown; reset: () => void }) => (
  <div className="min-h-screen">
    <RouteError {...props} />
  </div>
);

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: ({ matches }) => {
    const seo = buildRootHead(matches[matches.length - 1]?.pathname ?? "/");
    return {
      meta: seo.meta,
      links: [{ rel: "stylesheet", href: appCss }, ...seo.links],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeMetaColor />
        <Outlet />
        <Toaster position="top-center" richColors />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
