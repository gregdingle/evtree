import Link from "next/link";

import { BrandBar } from "@/components/BrandBar";
import { StaticPage } from "@/components/StaticPage";
import { APP_NAME } from "@/lib/app-name";

export default function UserGuide() {
  return (
    <StaticPage
      linkToHome={true}
      nextLabel="Start Building"
      nextHref="/builder"
    >
      <h1 className="mb-4 text-3xl sm:text-5xl">User Guide</h1>{" "}
      <div className="mx-8 flex flex-col items-center text-lg leading-relaxed font-medium">
        <p className="my-4">
          We wrote this user guide to help you get the most out of {APP_NAME}.
          It covers all the main features and functionality of the app, with
          step-by-step instructions and helpful tips.
        </p>
        <BrandBar />
        <p className="my-4 text-2xl font-semibold">
          {/* TODO: the PDF is out of date. Its screenshots show the builder
          before its new font and colors. Its source is not in the repo. Add a
          section about the Issues
          page, see Issues.tsx: what an issue is, how the nodes of an issue are
          grouped by their description and branch labels, and how to export
          it. */}
          {/* TODO: add a section about the chat with AI, see Chat.tsx: that
          it is about the current tree and what is selected, that what you
          ask for is done at once and can be undone, that what the AI
          suggests waits for Accept or Reject, and where the case description
          is kept. */}
          <Link
            href="/user-guide/TreeDecisons User Guide.pdf"
            className="bluelink"
            target="_blank"
          >
            Download PDF
          </Link>
        </p>
        <BrandBar />
        <p className="my-4">
          <Link className="bluelink" href="/learn">
            Click here
          </Link>{" "}
          to learn more about Decision Tree Analysis in general.
        </p>
      </div>
    </StaticPage>
  );
}
