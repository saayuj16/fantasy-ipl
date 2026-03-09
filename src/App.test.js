import { render, screen } from '@testing-library/react';
import App from './App';

test('renders fantasy ipl heading', () => {
  render(<App />);
  expect(screen.getByText(/fantasy ipl hq/i)).toBeInTheDocument();
});
