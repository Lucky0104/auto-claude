import Link from "next/link";

export const metadata = { title: "Privacy Policy — Meta Auto-Commenter" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-16">
      <h1 className="text-3xl font-bold">Privacy Policy</h1>
      <p className="text-sm text-zinc-500">Last updated: July 2026</p>

      <section className="space-y-3 text-zinc-700 dark:text-zinc-300">
        <h2 className="text-xl font-semibold">What this platform does</h2>
        <p>
          Meta Auto-Commenter lets a business connect its own Facebook Pages
          and Instagram Business accounts and automatically reply to public
          comments on its posts using pre-approved response templates.
        </p>

        <h2 className="text-xl font-semibold">Data we store</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            Your Facebook profile basics (name, id, email) to create your
            account.
          </li>
          <li>
            Page and Instagram account identifiers plus access tokens, stored
            encrypted (AES-256-GCM), used solely to read comments and post
            replies on your behalf.
          </li>
          <li>
            Public comments on your posts (text, commenter name) and the
            replies we posted, retained so we never reply to the same comment
            twice and so you can audit activity.
          </li>
          <li>Your response templates synced from your Google Sheet.</li>
        </ul>

        <h2 className="text-xl font-semibold">What we never do</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>We never post anything except replies to comments on your own posts.</li>
          <li>We never sell or share your data with third parties.</li>
          <li>
            Comment text is processed by Anthropic&apos;s Claude API solely to
            detect the comment&apos;s topic and language.
          </li>
        </ul>

        <h2 id="data-deletion" className="text-xl font-semibold">
          Data deletion
        </h2>
        <p>
          Removing the app from your Facebook Settings automatically revokes
          our access and disables all automation. You can also request full
          deletion of your data by contacting the workspace owner or removing
          the app — Facebook then notifies us via a Data Deletion Callback and
          we delete your access tokens and disable your pages. Comment history
          is deleted on request.
        </p>
      </section>

      <Link href="/" className="text-sm underline">
        ← Back to home
      </Link>
    </main>
  );
}
