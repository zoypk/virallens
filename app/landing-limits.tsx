'use client';

import { useEffect, useState } from 'react';
import { publicConfigSchema } from '../shared/api';
import { formatMiB, request } from './api-client';

export function LandingLimits() {
  const [description, setDescription] = useState('Text-based PDFs · English first');

  useEffect(() => {
    const controller = new AbortController();
    request('/api/limits', publicConfigSchema, { signal: controller.signal }).then(({ limits }) => {
      setDescription(`Text-based PDFs · Up to ${formatMiB(limits.maxUploadBytes)} and ${limits.maxPdfPages} pages each`);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  return <p className="landing-limits">{description}</p>;
}
