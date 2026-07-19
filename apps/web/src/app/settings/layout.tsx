import Link from "next/link";

export default function SettingsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex h-screen bg-[color:var(--background)]">
      {/* 侧边栏 */}
      <div className="w-[220px] shrink-0 border-r border-[color:var(--line)] flex flex-col">
        <div className="px-4 py-3 border-b border-[color:var(--line)]">
          <Link href="/" className="text-xs text-[color:var(--muted)] hover:text-[color:var(--foreground)] transition-colors">
            &larr; Back to Chat
          </Link>
          <h1 className="mt-1 text-lg font-semibold">Settings</h1>
        </div>
        <nav className="flex-1 p-2">
          <Link
            href="/settings/models"
            className="block rounded-md px-3 py-2 text-sm font-medium text-[color:var(--foreground)] bg-[color:var(--panel-strong)]"
          >
            Models
          </Link>
        </nav>
      </div>

      {/* 内容区域 */}
      <div className="flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
