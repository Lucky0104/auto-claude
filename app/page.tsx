import Link from "next/link";

const ERROR_MESSAGES: Record<string, string> = {
  facebook_login_cancelled: "Facebook login was cancelled. Try again when ready.",
  invalid_oauth_state: "The login attempt expired. Please try again.",
  facebook_connection_failed:
    "We couldn't complete the Facebook connection. Please try again.",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; auth?: string }>;
}) {
  const params = await searchParams;
  const error = params.error ? ERROR_MESSAGES[params.error] : null;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col items-center justify-center gap-8 px-6 text-center">
      <div className="space-y-4">
        <p className="text-sm font-semibold uppercase tracking-widest text-blue-600">
          Meta Auto-Commenter
        </p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          Reply to every Facebook & Instagram comment. Automatically.
        </h1>
        <p className="mx-auto max-w-xl text-lg text-zinc-600 dark:text-zinc-400">
          Connect your Meta Business pages, keep your answers in a Google
          Sheet, and let AI detect each comment&apos;s intent and language —
          then reply once, and only once.
        </p>
      </div>

      {error && (
        <p className="rounded-md bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}
      {params.auth === "required" && !error && (
        <p className="rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
          Please log in to access the dashboard.
        </p>
      )}

      <a
        href="/api/meta/login"
        className="inline-flex h-12 items-center gap-3 rounded-lg bg-[#1877F2] px-6 text-base font-semibold text-white shadow-lg transition hover:bg-[#0f6ae0]"
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6 fill-current" aria-hidden>
          <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047v-2.66c0-3.026 1.792-4.697 4.533-4.697 1.313 0 2.686.236 2.686.236v2.971H15.83c-1.491 0-1.956.931-1.956 1.886v2.264h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
        </svg>
        Login with Facebook
      </a>

      <div className="grid gap-4 pt-8 text-left sm:grid-cols-3">
        {[
          {
            title: "Multi-language AI",
            body: "Hindi, English, Hinglish, Bengali, Marathi — the comment's language is auto-detected and matched.",
          },
          {
            title: "Google Sheet answers",
            body: "Your team edits replies in a familiar sheet. The platform syncs it automatically.",
          },
          {
            title: "Reply exactly once",
            body: "Every comment gets one reply — never two, even during Meta webhook retries.",
          },
        ].map((f) => (
          <div
            key={f.title}
            className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <h3 className="font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {f.body}
            </p>
          </div>
        ))}
      </div>

      <footer className="pt-8 text-sm text-zinc-500">
        <Link href="/privacy" className="underline">
          Privacy Policy & Data Deletion
        </Link>
      </footer>
    </main>
  );
}
