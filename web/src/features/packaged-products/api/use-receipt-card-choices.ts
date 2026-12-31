import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CardShareSource, ShareCard } from '@finance-tracker/domain';
import { supabase } from '@/shared/lib/supabase-client';
import { wrapError } from '@/shared/utils/wrap-error';
import { receiptCardChoicesQueryKey } from './packaged-products-query-keys';

// prettier-ignore
const CARD_COLUMNS = 'id, name, nutrition_basis, energy_kj, energy_kcal, fat_g, saturated_fat_g, carbohydrate_g, sugars_g, fibre_g, protein_g, salt_g, allergens, allergen_traces';

export type OptionCard = ShareCard & { name: string };

export type LineCardShare = {
  item_id: string;
  card: OptionCard;
  qty: number;
  source: CardShareSource;
};

export type ProductCardGroup = {
  /** The card used for units nobody chose; null = the average of the group. */
  usual_card: OptionCard | null;
  options: OptionCard[];
};

export type ReceiptCardChoices = {
  /** Only products that stand for several cards, by product id. */
  groups: Record<string, ProductCardGroup>;
  shares: LineCardShare[];
};

async function fetchReceiptCardChoices(
  receiptId: string,
  productIds: string[],
): Promise<ReceiptCardChoices> {
  const options = await supabase
    .from('product_card_options')
    .select('product_id, packaged_product_id')
    .in('product_id', productIds);
  if (options.error) throw options.error;
  if (options.data.length === 0) return { groups: {}, shares: [] };

  const grouped = [...new Set(options.data.map((row) => row.product_id))];
  const [products, shares] = await Promise.all([
    supabase.from('products').select('id, packaged_product_id').in('id', grouped),
    supabase
      .from('v_item_card_shares')
      .select('item_id, packaged_product_id, qty, source')
      .eq('receipt_id', receiptId)
      .in('product_id', grouped),
  ]);
  if (products.error) throw products.error;
  if (shares.error) throw shares.error;

  const cardIds = new Set(
    [...options.data, ...products.data, ...shares.data].flatMap((row) =>
      row.packaged_product_id == null ? [] : [row.packaged_product_id],
    ),
  );
  const cards = await supabase
    .from('packaged_products')
    .select(CARD_COLUMNS)
    .in('id', [...cardIds])
    .order('name');
  if (cards.error) throw cards.error;
  const cardById = new Map(cards.data.map((card) => [card.id, card]));

  return {
    groups: Object.fromEntries(
      products.data.map((product) => {
        const ids = new Set(
          options.data
            .filter((row) => row.product_id === product.id)
            .map((row) => row.packaged_product_id),
        );
        return [
          product.id,
          {
            usual_card: cardById.get(product.packaged_product_id ?? '') ?? null,
            options: cards.data.filter((card) => ids.has(card.id)),
          },
        ];
      }),
    ),
    shares: shares.data.flatMap((row) => {
      const card = cardById.get(row.packaged_product_id ?? '');
      if (!card || row.item_id == null || row.qty == null) return [];
      return [{ item_id: row.item_id, card, qty: row.qty, source: row.source as CardShareSource }];
    }),
  };
}

/** What the purchases of one receipt may be, and what was chosen for them (ADR-0041). */
export function useReceiptCardChoices(receiptId: string, productIds: string[]) {
  return useQuery<ReceiptCardChoices>({
    queryKey: [...receiptCardChoicesQueryKey, receiptId, productIds],
    queryFn:
      productIds.length > 0 ? () => fetchReceiptCardChoices(receiptId, productIds) : skipToken,
  });
}

export type SetItemCardChoicesVars = {
  itemId: string;
  choices: { card_id: string; qty: number }[];
};

export function useSetItemCardChoicesMutation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, SetItemCardChoicesVars>({
    mutationFn: async ({ itemId, choices }) => {
      const { error } = await supabase.rpc('set_item_card_choices', {
        p_item_id: itemId,
        p_choices: choices,
      });
      if (error) throw wrapError('Не вдалося зберегти вибір', error);
    },
    // Awaited: the next tap is computed from the refreshed shares.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: receiptCardChoicesQueryKey }),
  });
}
