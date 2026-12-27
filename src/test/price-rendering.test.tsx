import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AnimatedPrice } from '@/components/landing/AnimatedPrice';

it('renders the actual price without viewport observation, including server output', () => {
  expect(renderToStaticMarkup(<AnimatedPrice value={499} />)).toContain('499');
  const { rerender } = render(<AnimatedPrice value={499} />);
  expect(screen.getByText('499')).toBeInTheDocument();
  rerender(<AnimatedPrice value={69.5} />);
  expect(screen.getByText('69.5')).toBeInTheDocument();
  expect(screen.queryByText('499')).not.toBeInTheDocument();
});
