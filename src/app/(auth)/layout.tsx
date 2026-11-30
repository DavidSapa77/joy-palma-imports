/**
 * Public auth screens (UI spec §4.1). `.dark` + `.auth-theme` switch the shared
 * components to the sign-in colours; each page renders <AuthShell> for the
 * split brand layout.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="dark auth-theme min-h-dvh bg-background">{children}</div>;
}
