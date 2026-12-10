"use client";

import { useEffect, useState } from "react";

import { getStorage } from "@firebase/storage";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import {
  ReCaptchaV3Provider,
  getToken,
  initializeAppCheck,
  onTokenChanged,
} from "firebase/app-check";

import { CollapsiblePanel } from "@/components/CollapsiblePanel";
import { Histogram } from "@/components/Histogram";
import { Issues } from "@/components/Issues";
import { LeftSidePanel } from "@/components/LeftSidePanel";
import { MainTreeView } from "@/components/MainTreeView";
import { RightSidePanel } from "@/components/RightSidePanel";
import { Toolbar } from "@/components/Toolbar";
import { useChatStore } from "@/hooks/use-chat-store";
import { useTreeStore } from "@/hooks/use-tree-store";
import { firebaseApp } from "@/lib/firebase";
import { selectShowHistogram, selectShowIssues } from "@/lib/selectors";
import { downloadSharedTree, extractShareHash } from "@/lib/share";

// NOTE: Module-level so React Strict Mode's double effect run warns only once.
let hasWarnedAppCheckFailure = false;

// NOTE: App Check reports a server rejection (fetch-status-error) to callers
// as initial-throttle, then throttled while it backs off, with the HTTP
// status in customData.
function describeAppCheckFailure(error: unknown): string {
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  const httpStatus =
    error instanceof Error && "customData" in error
      ? (error.customData as { httpStatus?: number } | undefined)?.httpStatus
      : undefined;
  switch (code) {
    case "appCheck/recaptcha-error":
      return "App Check unavailable: reCAPTCHA could not produce a token (site key, domain, or blocked script)";
    case "appCheck/fetch-network-error":
      return "App Check unavailable: could not reach Firebase";
    case "appCheck/initial-throttle":
    case "appCheck/throttled":
    case "appCheck/fetch-status-error":
      return `App Check rejected by Firebase (HTTP ${httpStatus ?? "error"})${
        process.env.NODE_ENV === "development"
          ? "; register the debug token logged above"
          : ""
      }`;
    default:
      return `App Check failed (${code || String(error)})`;
  }
}

export default function Builder() {
  // NOTE: Prevents hydration mismatch on server-side rendering caused by
  // Zustand loading from localStorage. See
  // https://nextjs.org/docs/messages/react-hydration-error#solution-1-using-useeffect-to-run-on-the-client-only
  const [isValidClient, setIsValidClient] = useState(false);

  useEffect(() => {
    if (!firebaseApp) {
      console.warn(
        "[EVTree] Firebase app is not initialized, skipping App Check",
      );
      if (!isValidClient) {
        // TODO: fix this lint error instead of suppressing it
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setIsValidClient(true);
      }
      return;
    }
    // See https://stackoverflow.com/questions/77482473/next-js-firebase-appcheck-error-recaptcha-placeholder-element-must-be-an-ele
    if (process.env.NODE_ENV === "development") {
      // @ts-expect-error: see https://firebase.google.com/docs/app-check/web/debug-provider
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    const firebaseAppCheck = initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaV3Provider(
        process.env["NEXT_PUBLIC_RECAPTCHA_SITE_KEY"]!,
      ),
    });
    // NOTE: onTokenChanged keeps the status current across token refreshes,
    // but Firebase skips its error callback in debug mode, so the getToken
    // result below also sets it.
    const { setAppCheckFailed } = useChatStore.getState();
    const unsubscribe = onTokenChanged(
      firebaseAppCheck,
      () => setAppCheckFailed(false),
      () => setAppCheckFailed(true),
    );
    getToken(firebaseAppCheck)
      .then(() => {
        setAppCheckFailed(false);
        // eslint-disable-next-line no-console
        console.debug("[EVTree] Client validated by Firebase App Check");
      })
      .catch((error: unknown) => {
        setAppCheckFailed(true);
        // NOTE: The builder is local-first, so it still renders when App
        // Check fails. Firebase enforces App Check server-side, so features
        // that call Firebase (such as AI) keep failing closed.
        if (hasWarnedAppCheckFailure) return;
        hasWarnedAppCheckFailure = true;
        console.warn(
          `[EVTree] ${describeAppCheckFailure(error)}; cloud features disabled`,
        );
      })
      .finally(() => {
        setIsValidClient(true);
      });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showHistogram = useTreeStore(selectShowHistogram);
  const showIssues = useTreeStore(selectShowIssues);

  if (!isValidClient) {
    // QUESTION: put some kind of loading spinner here?
    return null;
  }

  return (
    <ReactFlowProvider>
      {isValidClient && <ShareLinkLoader />}
      <div
        // NOTE: fixed positioning with inset-0 tells the element to attach itself
        // to all four edges of the viewport
        className="evtree fixed inset-0"
      >
        <div className="flex h-full flex-col">
          {/* NOTE: Responsive design! Read-only mode for below medium size screens */}
          <div className="hidden border-b md:block">
            <Toolbar />
          </div>
          {/* NOTE: min-h-0 so the side panels fit the viewport and can scroll */}
          <div className="flex min-h-0 flex-1">
            <div className="border-r">
              <CollapsiblePanel side="left">
                <LeftSidePanel />
              </CollapsiblePanel>
            </div>
            <div className="w-screen bg-amber-50 dark:bg-neutral-900">
              {/* TODO: consider keeping the active view in the hash of the URL,
              such as #view=histogram or #view=issues, so that a view can be
              linked to, reloaded, and reached with the back button. The hash
              already carries a shared tree, see ShareLinkLoader, so the two
              would have to be read and written together. */}
              {showIssues ? (
                <Issues className="px-16 py-4" />
              ) : showHistogram ? (
                <Histogram className="px-16 py-4" />
              ) : (
                <MainTreeView />
              )}
            </div>
            {/* NOTE: Responsive design! Read-only mode for below medium size screens */}
            <div className="hidden border-l md:block">
              <CollapsiblePanel side="right">
                <RightSidePanel />
              </CollapsiblePanel>
            </div>
          </div>
        </div>
      </div>
    </ReactFlowProvider>
  );
}

/**
 * NOTE: This will replace an existing tree that has the same ID.
 * QUESTION: should we warn the user when the current tree updatedAt is more recent?
 * NOTE: earlier versions used root / path; now we use /builder/
 */
function ShareLinkLoader() {
  const { fitView } = useReactFlow();

  // Handle shared tree links (#share=abc123&key=...)
  useEffect(() => {
    const handleHashChange = () => {
      const shareData = extractShareHash();

      if (shareData) {
        // eslint-disable-next-line no-console
        console.debug(
          `[EVTree] Downloading tree ${shareData.hash} with key ${shareData.key}`,
        );
        if (!firebaseApp) {
          console.error("[EVTree] Firebase app is not initialized");
          window.alert(
            `Failed to load shared tree: Firebase is not initialized`,
          );
          return;
        }
        const firebaseStorage = getStorage(firebaseApp);
        downloadSharedTree(shareData.hash, shareData.key, firebaseStorage)
          .then((tree) => {
            useTreeStore.getState().loadTree(tree, true);
            // Clear the hash after successful load
            window.history.replaceState(null, "", window.location.pathname);
            // NOTE: this is not too early. React Flow queues a fitView() until
            // it next has nodes that are all measured, so it fits to the
            // loaded tree once the canvas has rendered it.
            fitView();
            // eslint-disable-next-line no-console
            console.debug(
              `[EVTree] Download complete, loading tree "${tree.name}"`,
            );
          })
          .catch((error) => {
            // TODO: better notification
            console.error("[EVTree] Failed to load shared tree:", error);
            window.alert(
              `Failed to load shared tree: ${(error as Error).message}`,
            );
          });
      }
    };

    // Check hash on initial load
    handleHashChange();

    // Listen for hash changes
    window.addEventListener("hashchange", handleHashChange);

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, [fitView]);

  return <></>;
}
