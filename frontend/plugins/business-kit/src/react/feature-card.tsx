import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';

interface FeatureCardProps {
  variant: 'folder' | 'ticket' | 'orbit';
  label: string;
  icon: ReactNode;
  detail?: string;
  meta?: string;
  onOpen?: () => void;
}

/** 独立入口或只读摘要；不在卡内嵌套第二个交互目标。 */
export function WorkbenchFeatureCard({ variant, icon, label, meta, detail, onOpen }: FeatureCardProps) {
  const Root = onOpen ? 'button' : 'div';
  return <Root className="studio-feature-card" data-shape={variant}
    type={onOpen ? 'button' : undefined} onClick={onOpen}>
    <span className="feature-heading">
      <span aria-hidden className="feature-icon">{icon}</span>
      {meta && <span>{meta}</span>}
      {onOpen && <ArrowUpRight aria-hidden className="feature-arrow" size={18} />}
    </span>
    <span className="feature-label">{label}</span>
    {detail && <span className="feature-detail">{detail}</span>}
  </Root>;
}
