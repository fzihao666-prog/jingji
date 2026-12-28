import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export function ProfileTestDetails({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <details className="profile-test-details" open>
      <summary>
        {title}
        {note && <small>{note}</small>}
        <ChevronDown size={16} aria-hidden />
      </summary>
      {children}
    </details>
  );
}
