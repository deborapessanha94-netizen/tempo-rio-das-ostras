import React from 'react';
import { Cloud, CloudDrizzle, CloudLightning, CloudRain, Sun } from 'lucide-react';
import type { ForecastCardIconKind } from '../services/forecastDailyCards';

interface ForecastWeatherIconProps {
  kind: ForecastCardIconKind;
  className?: string;
}

/**
 * Icone outline padronizado (Lucide 24x24, strokeWidth=2) para os cards diarios.
 * Nos dias com sol + nebulosidade/chuva/trovoada, renderiza o sol (#FF8244) integrado atras da nuvem.
 */
export const ForecastWeatherIcon: React.FC<ForecastWeatherIconProps> = ({
  kind,
  className = 'w-6 h-6 shrink-0',
}) => {
  switch (kind) {
    case 'clear':
      return <Sun className={`${className} text-[#FF8244]`} />;
    case 'storm':
      return <CloudLightning className={`${className} text-[#FF8244]`} />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-600 dark:text-sky-400`} />;
    case 'drizzle':
      return <CloudDrizzle className={`${className} text-sky-500 dark:text-sky-400`} />;
    case 'cloudy':
      return <Cloud className={`${className} text-slate-500 dark:text-slate-300`} />;
    case 'partly-cloudy':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M12 2v2" stroke="#FF8244" />
          <path d="m4.93 4.93 1.41 1.41" stroke="#FF8244" />
          <path d="M20 12h2" stroke="#FF8244" />
          <path d="m19.07 4.93-1.41 1.41" stroke="#FF8244" />
          <path d="M15.947 12.65a4 4 0 0 0-5.925-4.128" stroke="#FF8244" />
          <path
            d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"
            className="stroke-slate-500 dark:stroke-slate-300"
          />
        </svg>
      );
    case 'sun-drizzle':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M16.5 2.2v1.3" stroke="#FF8244" />
          <path d="m20.2 3.8-.9.9" stroke="#FF8244" />
          <path d="M21.8 7.5h-1.3" stroke="#FF8244" />
          <path d="m12.8 3.8.9.9" stroke="#FF8244" />
          <path d="M13.7 8.4a2.8 2.8 0 1 1 4.5 2.1" stroke="#FF8244" />
          <path
            d="M6.2 16.5h8.6a3 3 0 0 0 .4-5.97 4.3 4.3 0 0 0-8.1-.55 2.9 2.9 0 0 0-.9 6.52Z"
            className="stroke-sky-600 dark:stroke-sky-400"
          />
          <path d="M8 19.2l-.4 1.3" className="stroke-sky-500 dark:stroke-sky-400" />
          <path d="M11.3 19.6l-.4 1.3" className="stroke-sky-500 dark:stroke-sky-400" />
          <path d="M14.5 19.2l-.4 1.3" className="stroke-sky-500 dark:stroke-sky-400" />
        </svg>
      );
    case 'sun-rain':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M16.5 2.2v1.3" stroke="#FF8244" />
          <path d="m20.2 3.8-.9.9" stroke="#FF8244" />
          <path d="M21.8 7.5h-1.3" stroke="#FF8244" />
          <path d="m12.8 3.8.9.9" stroke="#FF8244" />
          <path d="M13.7 8.4a2.8 2.8 0 1 1 4.5 2.1" stroke="#FF8244" />
          <path
            d="M6.2 16h8.6a3 3 0 0 0 .4-5.97 4.3 4.3 0 0 0-8.1-.55 2.9 2.9 0 0 0-.9 6.52Z"
            className="stroke-sky-600 dark:stroke-sky-400"
          />
          <path d="M8 18.6l-.7 2.5" className="stroke-sky-600 dark:stroke-sky-400" />
          <path d="M11.4 18.6l-.7 2.9" className="stroke-sky-600 dark:stroke-sky-400" />
          <path d="M14.6 18.6l-.7 2.5" className="stroke-sky-600 dark:stroke-sky-400" />
        </svg>
      );
    case 'sun-storm':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M16.5 2.2v1.3" stroke="#FF8244" />
          <path d="m20.2 3.8-.9.9" stroke="#FF8244" />
          <path d="M21.8 7.5h-1.3" stroke="#FF8244" />
          <path d="m12.8 3.8.9.9" stroke="#FF8244" />
          <path d="M13.7 8.4a2.8 2.8 0 1 1 4.5 2.1" stroke="#FF8244" />
          <path
            d="M6.2 16h8.6a3 3 0 0 0 .4-5.97 4.3 4.3 0 0 0-8.1-.55 2.9 2.9 0 0 0-.9 6.52Z"
            stroke="#FF8244"
          />
          <path d="M11.8 16l-2 3.2h3l-1.6 3.1" stroke="#FF8244" />
        </svg>
      );
  }
};
