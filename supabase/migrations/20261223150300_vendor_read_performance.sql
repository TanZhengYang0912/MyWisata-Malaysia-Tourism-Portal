-- Vendor pages read slots, orders, refunds and chats by outlet or order; none of
-- these paths had a usable index.
CREATE INDEX IF NOT EXISTS idx_booking_slots_outlet_starts_at ON public.booking_slots (outlet_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_order_items_outlet_created_at ON public.order_items (outlet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_order_id ON public.refunds (order_id);
CREATE INDEX IF NOT EXISTS idx_chat_threads_outlet_id ON public.chat_threads (outlet_id);
