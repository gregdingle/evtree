import { StaticPage } from "@/components/StaticPage";

/**
 * Where to learn decision tree analysis: the book of Marjorie Corman Aaron,
 * and her site, which the landing page and the text pages are styled after.
 *
 * TODO: a link to the book on Amazon, which Marjorie asked for. Its address
 * is not known yet.
 *
 * TODO: Marjorie offered PDFs of her articles, to host here in place of the
 * links to her site.
 */
export default function Learn() {
  return (
    <StaticPage linkToHome={true}>
      <h1 className="mb-4 text-center text-3xl sm:text-5xl">Learn</h1>
      <div className="mx-8 text-lg leading-relaxed font-medium">
        <p className="my-4">
          <a
            target="_blank"
            className="bluelink"
            href="https://en.wikipedia.org/wiki/Decision_tree"
          >
            Decision Trees{" "}
          </a>{" "}
          are a powerful tool for analyzing and visualizing complex decisions.
        </p>
        <h2 className="my-4 text-2xl">The Book</h2>
        <p className="my-4">
          <em>Risk and Rigor: A Lawyer&apos;s Guide to Assessing Cases</em> by
          Marjorie Corman Aaron, published by DRI Press, explains how to assess
          a legal case with a decision tree, and how to talk about the result
          with a client.
        </p>
        <p className="my-4">
          <a
            target="_blank"
            className="bluelink"
            href="https://open.mitchellhamline.edu/dri_press/9/"
          >
            Download the chapters
          </a>
        </p>
        <h2 className="my-4 text-2xl">Risk and Rigor</h2>
        <p className="my-4">
          <a
            target="_blank"
            className="bluelink"
            href="https://www.riskandrigor.com/"
          >
            RiskandRigor.com
          </a>{" "}
          is the site of the book, for clients and lawyers.
        </p>
        <p className="my-4">
          <a
            target="_blank"
            className="bluelink"
            href="https://www.riskandrigor.com/articles-and-chapters"
          >
            Articles and chapters
          </a>
        </p>
        <p className="my-4">
          <a
            target="_blank"
            className="bluelink"
            href="https://www.riskandrigor.com/videos-2"
          >
            Videos
          </a>
        </p>
      </div>
    </StaticPage>
  );
}
