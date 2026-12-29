'use client';

import { useEffect, useRef } from 'react';
import type { SiteData } from '@/lib/api';
import { startSite } from './engine.js';

/** React pose le HTML une fois ; ensuite, seul le moteur d'animation y touche. */
export function Site({ html, data }: { html: string; data: SiteData }) {
  const root = useRef<HTMLDivElement>(null);
  const first = useRef(data);
  useEffect(() => startSite(root.current!, first.current), []);
  return <div ref={root} dangerouslySetInnerHTML={{ __html: html }} suppressHydrationWarning />;
}
