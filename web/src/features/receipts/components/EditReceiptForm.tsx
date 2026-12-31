import { useEffect, useState, type SubmitEvent } from 'react';
import { FormProvider } from 'react-hook-form';
import { useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router';
import type { Item, Receipt } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { useLeaveGuard } from '@/shared/hooks/use-leave-guard';
import { useAppUsers } from '@/features/auth';
import { useCategoryNames } from '@/features/categories';
import { useProductNames, useProducts } from '@/features/products';
import { useProductTaxonomy } from '@/features/products/api/use-products';
import { useReceiptForm, emptyItemRow } from '../hooks/use-receipt-form';
import { useUpdateReceiptMutation } from '../api/use-update-receipt-mutation';
import { useDeleteReceiptMutation } from '../api/use-delete-receipt-mutation';
import {
  SUPPORTED_CURRENCIES,
  type ItemFormValues,
  type ManualFormValues,
  type SupportedCurrency,
} from '../schemas/manual-form';
import { ReceiptFormFields } from './ReceiptFormFields';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import {
  isEditedItemIdentityUnchanged,
  resolvedEditedItemClassification,
} from '../utils/edited-item-classification';

type Props = {
  receipt: Receipt;
  items: Item[];
};

function toFormCurrency(currency: string): SupportedCurrency {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(currency)
    ? (currency as SupportedCurrency)
    : 'EUR';
}

function toFormRow(item: Item): ItemFormValues {
  return {
    product_id: item.product_id,
    original_item_id: item.id,
    product_name: item.product_name,
    raw_product_name: item.raw_product_name,
    store_product_code: item.store_product_code,
    product_url: item.product_url,
    product_image_url: item.product_image_url,
    product_family_id: item.product_family_id,
    product_variant_id: item.product_variant_id,
    brand: null,
    is_organic: null,
    product_metadata_override: false,
    category: item.category,
    qty: item.qty,
    unit_price_orig: item.unit_price_orig,
    consumed_by: item.consumed_by,
    note: item.note,
    wasted_qty: item.wasted_qty,
    // Preserve wasted_at on re-save: /edit shouldn't touch the spoilage
    // timestamp of items the user is just adjusting category/note for.
    wasted_at: item.wasted_at,
    discount_orig: item.discount_orig,
  };
}

export function EditReceiptForm({ receipt, items }: Props) {
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const categoryNames = useCategoryNames();
  const productNames = useProductNames();
  const productsQuery = useProducts();
  const taxonomyQuery = useProductTaxonomy();
  const appUsersQuery = useAppUsers();
  const update = useUpdateReceiptMutation();
  const remove = useDeleteReceiptMutation();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const { methods, itemsArray } = useReceiptForm({
    date: receipt.date,
    // Form input accepts HH:MM only; DB stores HH:MM:SS. Slice for display.
    time: receipt.time ? receipt.time.slice(0, 5) : null,
    store: receipt.store,
    store_address: receipt.store_address,
    currency: toFormCurrency(receipt.currency),
    paid_by: receipt.paid_by,
    source: receipt.source,
    note: receipt.note,
    photo_url: receipt.photo_url,
    photo_path: receipt.photo_path,
    merchant_order_id: receipt.merchant_order_id,
    raw_ocr_json: receipt.raw_ocr_json,
    items: items.length > 0 ? items.map(toFormRow) : [emptyItemRow()],
  });

  useLeaveGuard(methods.formState.isDirty);

  const allowlistEmails = appUsersQuery.data ?? [];
  // Preserve a legacy paid_by value (e.g. someone removed from the allowlist)
  // so editing an old receipt doesn't silently rewrite who paid.
  const paidByOptions = allowlistEmails.includes(receipt.paid_by)
    ? allowlistEmails
    : [...allowlistEmails, receipt.paid_by];

  useEffect(() => {
    const productById = new Map((productsQuery.data ?? []).map((product) => [product.id, product]));
    items.forEach((item, index) => {
      if (!item.product_id) return;
      const values = methods.getValues(`items.${index}`);
      const product = productById.get(item.product_id);
      if (!product || values?.original_item_id !== item.id || values.product_metadata_override)
        return;
      if (values.brand == null && product.brand != null) {
        methods.setValue(`items.${index}.brand`, product.brand, { shouldDirty: false });
      }
      if (values.is_organic == null && product.is_organic != null) {
        methods.setValue(`items.${index}.is_organic`, product.is_organic, { shouldDirty: false });
      }
    });
  }, [items, methods, productsQuery.data]);

  const onSubmit = methods.handleSubmit(async (values: ManualFormValues) => {
    await update.mutateAsync({
      id: receipt.id,
      existing: receipt,
      receipt: {
        date: values.date,
        time: values.time ?? null,
        store: values.store,
        store_address: values.store_address ?? null,
        currency: values.currency,
        paid_by: values.paid_by,
        source: values.source,
        note: values.note ?? null,
        photo_url: values.photo_url ?? null,
        photo_path: values.photo_path ?? null,
        merchant_order_id: values.merchant_order_id ?? null,
        raw_ocr_json: values.raw_ocr_json ?? null,
      },
      items: values.items.map((it) => {
        const manualOverride = it.product_metadata_override ?? false;
        // Receipt editing replaces rows. Retain the purchase-time snapshot only
        // when the identity is unchanged. A renamed or newly-added row starts
        // unknown unless the person explicitly chose taxonomy in this form.
        const classification = resolvedEditedItemClassification(
          items,
          it,
          values.store === receipt.store,
        );
        const identityUnchanged = isEditedItemIdentityUnchanged(
          items,
          it,
          values.store === receipt.store,
        );
        return {
          replaces_item_id: it.original_item_id ?? null,
          product_id: it.product_id ?? null,
          product_name: it.product_name,
          raw_product_name: it.raw_product_name,
          store_product_code: it.store_product_code ?? null,
          product_url: it.product_url ?? null,
          product_image_url: it.product_image_url ?? null,
          product_family_id: classification.product_family_id ?? null,
          product_variant_id: classification.product_variant_id ?? null,
          brand: manualOverride || identityUnchanged ? (it.brand ?? null) : null,
          is_organic: manualOverride || identityUnchanged ? (it.is_organic ?? null) : null,
          product_metadata_override: manualOverride,
          category: it.category,
          qty: it.qty,
          unit_price_orig: it.unit_price_orig,
          consumed_by: it.consumed_by,
          note: it.note ?? null,
          wasted_qty: it.wasted_qty ?? 0,
          wasted_at: it.wasted_at ?? null,
          discount_orig: it.discount_orig ?? 0,
        };
      }),
    });
    void navigate({ to: '/recent', search: { saved: receipt.id }, ignoreBlocker: true });
  });

  const handleFormSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    void onSubmit(e);
  };

  // Returns to wherever the user came from (keeping that page's filters or scroll),
  // and falls back to the list when the page was opened directly.
  const leaveToList = (ignoreBlocker: boolean) => {
    if (canGoBack) router.history.back({ ignoreBlocker });
    else void navigate({ to: '/recent', ignoreBlocker });
  };

  const handleConfirmDelete = () => {
    void (async () => {
      try {
        await remove.mutateAsync({ id: receipt.id });
        setConfirmOpen(false);
        leaveToList(true);
      } catch {
        setConfirmOpen(false);
      }
    })();
  };

  const busy = update.isPending || remove.isPending;

  return (
    <FormProvider {...methods}>
      <form onSubmit={handleFormSubmit}>
        <ReceiptFormFields
          itemsArray={itemsArray}
          categories={categoryNames}
          productNames={productNames}
          taxonomy={taxonomyQuery.data ?? { families: [], variants: [] }}
          paidByOptions={paidByOptions}
          saveError={update.isError ? update.error : remove.isError ? remove.error : null}
          actions={
            <>
              <Button type="submit" disabled={busy}>
                {update.isPending ? 'Зберігаю...' : 'Зберегти'}
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => leaveToList(false)}
                disabled={busy}
              >
                Скасувати
              </Button>
              <Button
                variant="danger"
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
                className="ml-auto"
              >
                Видалити
              </Button>
            </>
          }
        />
      </form>

      <DeleteConfirmDialog
        open={confirmOpen}
        pending={remove.isPending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmDelete}
      />
    </FormProvider>
  );
}
