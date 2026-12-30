import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PhotoRequestRow } from '../types';
import { PhotoRequestsList } from './PhotoRequestsList';

function request(overrides: Partial<PhotoRequestRow> = {}): PhotoRequestRow {
  return {
    id: 'r1',
    product_name: 'Butterkeks',
    store: 'Shop A',
    reason: 'На сайті магазину немає складу',
    requested_shots: ['nutrition', 'barcode'],
    created_at: '2026-12-29T10:00:00Z',
    ...overrides,
  };
}

describe('PhotoRequestsList', () => {
  it('takes no room when nothing is asked for', () => {
    const { container } = render(<PhotoRequestsList requests={[]} onDismiss={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('groups the products by store and names the shots', () => {
    render(
      <PhotoRequestsList
        requests={[
          request(),
          request({ id: 'r2', store: 'Shop B', product_name: 'Tee', requested_shots: [] }),
          request({ id: 'r3', product_name: 'Müsli' }),
        ]}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Сфотографувати (3)' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      expect.stringContaining('Shop A'),
      expect.stringContaining('Shop B'),
    ]);
    expect(
      screen.getAllByText('таблиця поживності, штрихкод · На сайті магазину немає складу'),
    ).toHaveLength(2);
  });

  it('dismisses one request and blocks only its button', () => {
    const onDismiss = vi.fn();
    render(
      <PhotoRequestsList
        requests={[request(), request({ id: 'r2', product_name: 'Tee' })]}
        busyId="r1"
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole('button', { name: 'Не треба фото: Butterkeks' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Не треба фото: Tee' }));
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith('r2');
  });
});
