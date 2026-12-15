import { ScanText } from 'lucide-react';
import Link from 'next/link';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link className="brand" href={href} aria-label="ViralLens home">
      <span className="brand-mark"><ScanText aria-hidden="true" size={20} strokeWidth={1.8} /></span>
      <span>ViralLens</span>
    </Link>
  );
}
