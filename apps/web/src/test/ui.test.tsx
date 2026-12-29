import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SimulatedBadge, StatCard, StatusBadge } from '../components/UI';
import { convertAreaDisplay, formatInr } from '../utils/format';

describe('FarmTwin UI & format utilities', () => {
  it('formats INR currency properly', () => {
    expect(formatInr(125000)).toContain('1,25,000');
  });

  it('converts Gujarat bigha accurately', () => {
    expect(convertAreaDisplay(4, 'bigha', 0.4)).toBe('10.0 bigha');
  });

  it('renders KPI card, status badge, and simulated telemetry badge', () => {
    render(
      <div>
        <SimulatedBadge label="Simulated Telemetry" />
        <StatCard label="Soil Moisture" value={54.2} decimals={1} suffix="%" />
        <StatusBadge status="optimal" />
      </div>
    );
    expect(screen.getByText('Simulated Telemetry')).toBeInTheDocument();
    expect(screen.getByText('Soil Moisture')).toBeInTheDocument();
    expect(screen.getByText('optimal')).toBeInTheDocument();
  });
});
