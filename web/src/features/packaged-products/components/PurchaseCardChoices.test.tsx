import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PurchaseCardChoices } from './PurchaseCardChoices';
import type { OptionCard, ReceiptCardChoices } from '../api/use-receipt-card-choices';

const mocks = vi.hoisted(() => ({
  data: { current: undefined as ReceiptCardChoices | undefined },
  requested: vi.fn(),
  choose: vi.fn(),
  link: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, params }: { children: React.ReactNode; params: { id: string } }) => (
    <a href={`/packaged-products/${params.id}`}>{children}</a>
  ),
}));
vi.mock('../api/use-receipt-card-choices', () => ({
  useReceiptCardChoices: (...args: unknown[]) => {
    mocks.requested(...args);
    return { isError: false, data: mocks.data.current };
  },
  useSetItemCardChoicesMutation: () => ({ isPending: false, isError: false, mutate: mocks.choose }),
}));
vi.mock('../api/use-link-store-product-mutation', () => ({
  useLinkStoreProductMutation: () => ({ isPending: false, isError: false, mutate: mocks.link }),
}));

function card(id: string, name: string, extra: Partial<OptionCard> = {}): OptionCard {
  return {
    id,
    name,
    nutrition_basis: 'per_100_g',
    energy_kj: null,
    energy_kcal: 500,
    fat_g: 30,
    saturated_fat_g: null,
    carbohydrate_g: null,
    sugars_g: null,
    fibre_g: null,
    protein_g: null,
    salt_g: null,
    allergens: ['milk'],
    allergen_traces: [],
    ...extra,
  };
}
const nut = card('c1', 'Riegel Nuss', { allergens: ['milk', 'nuts'] });
const mint = card('c2', 'Riegel Minze', { energy_kcal: 560, fat_g: null });

const line = (qty: number, extra = {}) => ({
  id: 'i1',
  product_id: 'p1',
  product_name: 'Riegel',
  qty,
  total_orig: qty,
  ...extra,
});

function data(shares: [OptionCard, number, 'chosen' | 'linked' | 'average'][]): ReceiptCardChoices {
  return {
    groups: { p1: { usual_card: null, options: [nut, mint] } },
    shares: shares.map(([shared, qty, source]) => ({ item_id: 'i1', card: shared, qty, source })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.data.current = data([
    [nut, 1.5, 'average'],
    [mint, 1.5, 'average'],
  ]);
});

describe('PurchaseCardChoices', () => {
  it('stays out of the way when no product has several cards', () => {
    mocks.data.current = { groups: {}, shares: [] };
    const { container } = render(<PurchaseCardChoices receiptId="r1" items={[line(1)]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('asks only about purchases, not refunds or lines without a product', () => {
    render(
      <PurchaseCardChoices
        receiptId="r1"
        items={[
          line(3),
          line(1, { id: 'i2', product_id: 'p9', total_orig: -1 }),
          line(1, { id: 'i3', product_id: null }),
        ]}
      />,
    );
    expect(mocks.requested).toHaveBeenCalledWith('r1', ['p1']);
  });

  it('marks the average, its gaps and the allergens that depend on the flavour', () => {
    render(<PurchaseCardChoices receiptId="r1" items={[line(3)]} />);
    expect(screen.getByText('не вибрано: 3')).toBeInTheDocument();
    expect(screen.getByText('Середнє по варіантах: 2')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Енергія ≈ 530 ккал/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Жири ≈ 30 г\s*відомо для 1 з 2/ })).toBeInTheDocument();
    expect(screen.getByText('Алергени: молоко')).toBeInTheDocument();
    expect(screen.getByText('Алергени, залежно від варіанта: горіхи')).toBeInTheDocument();
  });

  it('counts pieces, keeping what is chosen already', () => {
    mocks.data.current = data([
      [nut, 2, 'chosen'],
      [nut, 0.5, 'average'],
      [mint, 0.5, 'average'],
    ]);
    render(<PurchaseCardChoices receiptId="r1" items={[line(3)]} />);
    expect(screen.getByText('не вибрано: 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Більше: Riegel Minze' }));
    expect(mocks.choose).toHaveBeenLastCalledWith({
      itemId: 'i1',
      choices: [
        { card_id: 'c1', qty: 2 },
        { card_id: 'c2', qty: 1 },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Менше: Riegel Nuss' }));
    expect(mocks.choose).toHaveBeenLastCalledWith({
      itemId: 'i1',
      choices: [{ card_id: 'c1', qty: 1 }],
    });
  });

  it('cannot choose more pieces than were bought', () => {
    mocks.data.current = data([
      [nut, 2, 'chosen'],
      [mint, 1, 'chosen'],
    ]);
    render(<PurchaseCardChoices receiptId="r1" items={[line(3)]} />);
    expect(screen.getByText('вибрано')).toBeInTheDocument();
    expect(screen.getByText('Середнє за вибраними варіантами')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Більше: Riegel Nuss' })).toBeDisabled();
  });

  it('takes one tap for a single piece or a weight, and another to undo it', () => {
    mocks.data.current = data([[nut, 0.35, 'chosen']]);
    render(<PurchaseCardChoices receiptId="r1" items={[line(0.35)]} />);
    expect(screen.getByText('З картки «Riegel Nuss»')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Це був: Riegel Minze' }));
    expect(mocks.choose).toHaveBeenLastCalledWith({
      itemId: 'i1',
      choices: [{ card_id: 'c2', qty: 0.35 }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Це був: Riegel Nuss' }));
    expect(mocks.choose).toHaveBeenLastCalledWith({ itemId: 'i1', choices: [] });
  });

  it('sets the usual flavour of the product and goes back to the average', () => {
    mocks.data.current = data([[mint, 3, 'linked']]);
    mocks.data.current.groups.p1!.usual_card = mint;
    render(<PurchaseCardChoices receiptId="r1" items={[line(3)]} />);
    const select = screen.getByRole('combobox');
    expect(select).toHaveValue('c2');
    expect(within(select).getAllByRole('option')).toHaveLength(3);
    fireEvent.change(select, { target: { value: 'c1' } });
    expect(mocks.link).toHaveBeenLastCalledWith({ productIds: ['p1'], packagedProductId: 'c1' });
    fireEvent.change(select, { target: { value: '' } });
    expect(mocks.link).toHaveBeenLastCalledWith({ productIds: ['p1'], packagedProductId: null });
  });
});
