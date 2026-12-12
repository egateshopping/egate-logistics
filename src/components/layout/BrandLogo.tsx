import wordmark from '@/assets/egate-wordmark.svg';
import wordmarkOnNavy from '@/assets/egate-wordmark-on-navy.svg';
import { useTheme } from '@/contexts/ThemeContext';

// The Egate International wordmark, the same file as the website. "onDark" picks the white version
// for navy bands; otherwise the version follows the light or dark theme.
export function BrandLogo({ className = 'h-6 w-auto', onDark = false }: { className?: string; onDark?: boolean }) {
  const { isDark } = useTheme();
  return <img src={onDark || isDark ? wordmarkOnNavy : wordmark} alt="Egate International" className={className} />;
}
