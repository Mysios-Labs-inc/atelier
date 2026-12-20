// The shop's mark: a workshop with its door open, the door in brass. Shared by the full-screen app and the sidebar.
export function Mark() {
  return (
    <svg className="s-mark" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 9.2 10 3.5l6.5 5.7V16.5h-13z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 16.5v-4.2h4v4.2" fill="none" stroke="var(--s-brass)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
