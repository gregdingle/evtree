import Link from "next/link";

export function StaticPage({
  linkToHome,
  nextLabel,
  nextHref,
  className = "",
  children,
}: {
  linkToHome: boolean;
  // NOTE: added to the classes of the box of the page. The weight of the text
  // is set by each page: semibold on the landing page, and medium for the
  // body of the text pages, with semibold headings, see the box below.
  className?: string;
  children: React.ReactNode;
  nextHref?: string;
  nextLabel?: string;
}) {
  return (
    <div className="min-h-screen w-full">
      <div
        className={`
    underlined-links
    relative
    mx-auto
    flex
    flex-col
    items-center
    justify-center
    rounded
    border
    bg-amber-50
    py-8
    font-brand
    sm:w-lg
    md:my-16
    md:w-xl
    md:py-16
    lg:w-2xl
    dark:bg-neutral-900
    [&_h1]:font-semibold
    [&_h2]:font-semibold
    ${className}`}
        // NOTE: neutral-900 is #171717, very close to ReactFlow default dark mode (#141414)
      >
        {linkToHome && (
          <Link
            href="/"
            className="bluelink absolute top-4 left-4 font-semibold md:top-8 md:left-8"
          >
            ◁ Home
          </Link>
        )}
        {nextLabel && nextHref && (
          <Link
            href={nextHref}
            className="bluelink absolute top-4 right-4 font-semibold md:top-8 md:right-8"
          >
            {nextLabel}{" "}
            <span
              // HACK: see https://stackoverflow.com/questions/17995873/black-left-right-pointing-triangles-not-the-same-size
              style={{
                transform: "rotate(180deg)",
                display: "inline-block",
                verticalAlign: "baseline",
                paddingTop: "1px",
              }}
            >
              ◁
            </span>
          </Link>
        )}

        {children}

        {nextLabel && nextHref && (
          <div className="mt-8">
            <Link
              href="/"
              className="bluelink bottom-4 left-4 px-2 font-semibold md:bottom-8 md:left-8"
            >
              ◁ Home
            </Link>
            &nbsp;&nbsp;
            <Link
              href={nextHref}
              className="bluelink bottom-4 left-4 px-2 font-semibold md:bottom-8 md:left-8"
            >
              {nextLabel}{" "}
              <span
                // HACK: see https://stackoverflow.com/questions/17995873/black-left-right-pointing-triangles-not-the-same-size
                style={{
                  transform: "rotate(180deg)",
                  display: "inline-block",
                  verticalAlign: "baseline",
                  paddingTop: "1px",
                }}
              >
                ◁
              </span>
            </Link>
          </div>
        )}
        <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-center text-xs text-gray-500">
          © 2025–{new Date().getFullYear()} Greg Dingle & Marjorie Aaron
        </div>
      </div>
    </div>
  );
}
