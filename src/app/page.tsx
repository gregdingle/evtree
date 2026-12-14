import React from "react";

import Image from "next/image";
import Link from "next/link";

import { BrandBar } from "@/components/BrandBar";
import { StaticPage } from "@/components/StaticPage";
import { APP_NAME } from "@/lib/app-name";

export default function Home() {
  return (
    <StaticPage
      linkToHome={false}
      // NOTE: semibold on the landing page only, to go with
      // https://www.riskandrigor.com/. Not on the text pages, which have
      // longer text.
      className="font-semibold"
    >
      <h2 className="text-2xl">Welcome to</h2>
      <Image
        // NOTE: the color logo, as in the browser tab, see layout.tsx, and
        // the builder, see Toolbar.tsx. See also scripts/generate-logo.mjs
        src="/logo-color.svg"
        alt={`${APP_NAME} logo`}
        width={128}
        height={128}
        className="w-24 sm:w-32"
      />
      <h1 className="mb-4 text-3xl sm:text-5xl">{APP_NAME}</h1>
      <p className="mx-8 mt-4 mb-2 text-center text-lg">
        Build elegant{" "}
        <a
          target="_blank"
          className="bluelink"
          href="https://en.wikipedia.org/wiki/Decision_tree"
        >
          decision trees
        </a>{" "}
        quickly.
      </p>
      <p className="mx-8 my-2 text-center text-lg">
        Create, edit, export, and share.
      </p>
      <p className="mx-8 mt-2 mb-4 text-center text-lg">
        <Link className="bluelink" href="/data-security">
          Private data
        </Link>
        {/*
    QUESTION: better reference? see also more academic
    https://martin.kleppmann.com/papers/local-first.pdf
    https://volodymyrpavlyshyn.medium.com/benefits-of-localfirst-for-the-good-of-all-e611e3ea823f

        */}
        , no account needed.
      </p>
      <BrandBar />
      <TocLink href="/builder" className="font-semibold">
        Start Building
      </TocLink>
      <BrandBar />
      <TocLink href="/about">About</TocLink>
      <TocLink href="/quick-start">Quick Start</TocLink>
      <TocLink href="/user-guide">User Guide</TocLink>
      <TocLink href="/data-security">Data Security</TocLink>
      <BrandBar />
      <footer className="my-6">
        <a
          href="mailto:gregdingle@gmail.com,maaron@just-decisions.com?subject=TreeDecisions"
          className="bluelink"
        >
          Contact
        </a>
        &nbsp;&middot;&nbsp;
        <a
          href="https://github.com/gregdingle/evtree/?tab=readme-ov-file#license"
          className="bluelink"
        >
          License
        </a>
        &nbsp;&middot;&nbsp;
        <a href="https://github.com/gregdingle/evtree/" className="bluelink">
          Source Code
        </a>
      </footer>
      <BrandBar />
      {/* NOTE: in place of a link to the book in the footer, see learn/page.tsx */}
      <p className="mx-8 my-4 text-center text-lg">
        Learn{" "}
        <Link className="bluelink" href="/learn">
          Decision Tree Analysis
        </Link>
        <br />
        and how to use it
      </p>
    </StaticPage>
  );
}

function TocLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2 className={`my-4 text-2xl ${className}`}>
      <Link href={href} className="bluelink">
        {children}
      </Link>
    </h2>
  );
}
