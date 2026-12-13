-- Consolidate the 27 built-in Superadmin staff_modules into 6 balanced sections
-- (Workspace, Reviews & Trust, Campaigns & Ads, Finance, Support & Growth, System)
-- without altering module keys, hrefs, active flags, atomic groups, or permissions.

UPDATE public.staff_modules
   SET section_key = CASE key
         WHEN 'overview' THEN 'workspace'
         WHEN 'orders' THEN 'workspace'
         WHEN 'vendor_approvals' THEN 'reviews'
         WHEN 'catalogue_review' THEN 'reviews'
         WHEN 'kyc_review' THEN 'reviews'
         WHEN 'recommendations' THEN 'reviews'
         WHEN 'promotion_campaigns' THEN 'campaigns'
         WHEN 'campaign_registrations' THEN 'campaigns'
         WHEN 'event_promotions' THEN 'campaigns'
         WHEN 'sponsored_placements' THEN 'campaigns'
         WHEN 'vendor_announcements' THEN 'campaigns'
         WHEN 'withdrawals' THEN 'finance'
         WHEN 'refunds' THEN 'finance'
         WHEN 'wallet_settings' THEN 'finance'
         WHEN 'wallet_approvers' THEN 'finance'
         WHEN 'payout_reports' THEN 'finance'
         WHEN 'reconciliation' THEN 'finance'
         WHEN 'support_tickets' THEN 'support'
         WHEN 'chat_reports' THEN 'support'
         WHEN 'moderation_words' THEN 'support'
         WHEN 'affiliate' THEN 'support'
         WHEN 'chatbot' THEN 'support'
         WHEN 'user_management' THEN 'system'
         WHEN 'access_control' THEN 'system'
         WHEN 'staff_conduct' THEN 'system'
         WHEN 'system_settings' THEN 'system'
         WHEN 'ai_assistant' THEN 'system'
         ELSE section_key
       END,
       section_label = CASE key
         WHEN 'overview' THEN 'Workspace'
         WHEN 'orders' THEN 'Workspace'
         WHEN 'vendor_approvals' THEN 'Reviews & Trust'
         WHEN 'catalogue_review' THEN 'Reviews & Trust'
         WHEN 'kyc_review' THEN 'Reviews & Trust'
         WHEN 'recommendations' THEN 'Reviews & Trust'
         WHEN 'promotion_campaigns' THEN 'Campaigns & Ads'
         WHEN 'campaign_registrations' THEN 'Campaigns & Ads'
         WHEN 'event_promotions' THEN 'Campaigns & Ads'
         WHEN 'sponsored_placements' THEN 'Campaigns & Ads'
         WHEN 'vendor_announcements' THEN 'Campaigns & Ads'
         WHEN 'withdrawals' THEN 'Finance'
         WHEN 'refunds' THEN 'Finance'
         WHEN 'wallet_settings' THEN 'Finance'
         WHEN 'wallet_approvers' THEN 'Finance'
         WHEN 'payout_reports' THEN 'Finance'
         WHEN 'reconciliation' THEN 'Finance'
         WHEN 'support_tickets' THEN 'Support & Growth'
         WHEN 'chat_reports' THEN 'Support & Growth'
         WHEN 'moderation_words' THEN 'Support & Growth'
         WHEN 'affiliate' THEN 'Support & Growth'
         WHEN 'chatbot' THEN 'Support & Growth'
         WHEN 'user_management' THEN 'System'
         WHEN 'access_control' THEN 'System'
         WHEN 'staff_conduct' THEN 'System'
         WHEN 'system_settings' THEN 'System'
         WHEN 'ai_assistant' THEN 'System'
         ELSE section_label
       END,
       section_label_key = CASE key
         WHEN 'overview' THEN 'navigationSections.workspace'
         WHEN 'orders' THEN 'navigationSections.workspace'
         WHEN 'vendor_approvals' THEN 'navigationSections.reviews'
         WHEN 'catalogue_review' THEN 'navigationSections.reviews'
         WHEN 'kyc_review' THEN 'navigationSections.reviews'
         WHEN 'recommendations' THEN 'navigationSections.reviews'
         WHEN 'promotion_campaigns' THEN 'navigationSections.campaigns'
         WHEN 'campaign_registrations' THEN 'navigationSections.campaigns'
         WHEN 'event_promotions' THEN 'navigationSections.campaigns'
         WHEN 'sponsored_placements' THEN 'navigationSections.campaigns'
         WHEN 'vendor_announcements' THEN 'navigationSections.campaigns'
         WHEN 'withdrawals' THEN 'navigationSections.finance'
         WHEN 'refunds' THEN 'navigationSections.finance'
         WHEN 'wallet_settings' THEN 'navigationSections.finance'
         WHEN 'wallet_approvers' THEN 'navigationSections.finance'
         WHEN 'payout_reports' THEN 'navigationSections.finance'
         WHEN 'reconciliation' THEN 'navigationSections.finance'
         WHEN 'support_tickets' THEN 'navigationSections.support'
         WHEN 'chat_reports' THEN 'navigationSections.support'
         WHEN 'moderation_words' THEN 'navigationSections.support'
         WHEN 'affiliate' THEN 'navigationSections.support'
         WHEN 'chatbot' THEN 'navigationSections.support'
         WHEN 'user_management' THEN 'navigationSections.system'
         WHEN 'access_control' THEN 'navigationSections.system'
         WHEN 'staff_conduct' THEN 'navigationSections.system'
         WHEN 'system_settings' THEN 'navigationSections.system'
         WHEN 'ai_assistant' THEN 'navigationSections.system'
         ELSE section_label_key
       END,
       section_sort_order = CASE key
         WHEN 'overview' THEN 10
         WHEN 'orders' THEN 10
         WHEN 'vendor_approvals' THEN 20
         WHEN 'catalogue_review' THEN 20
         WHEN 'kyc_review' THEN 20
         WHEN 'recommendations' THEN 20
         WHEN 'promotion_campaigns' THEN 30
         WHEN 'campaign_registrations' THEN 30
         WHEN 'event_promotions' THEN 30
         WHEN 'sponsored_placements' THEN 30
         WHEN 'vendor_announcements' THEN 30
         WHEN 'withdrawals' THEN 40
         WHEN 'refunds' THEN 40
         WHEN 'wallet_settings' THEN 40
         WHEN 'wallet_approvers' THEN 40
         WHEN 'payout_reports' THEN 40
         WHEN 'reconciliation' THEN 40
         WHEN 'support_tickets' THEN 50
         WHEN 'chat_reports' THEN 50
         WHEN 'moderation_words' THEN 50
         WHEN 'affiliate' THEN 50
         WHEN 'chatbot' THEN 50
         WHEN 'user_management' THEN 60
         WHEN 'access_control' THEN 60
         WHEN 'staff_conduct' THEN 60
         WHEN 'system_settings' THEN 60
         WHEN 'ai_assistant' THEN 60
         ELSE section_sort_order
       END,
       sort_order = CASE key
         WHEN 'overview' THEN 10
         WHEN 'orders' THEN 20
         WHEN 'vendor_approvals' THEN 10
         WHEN 'catalogue_review' THEN 20
         WHEN 'kyc_review' THEN 30
         WHEN 'recommendations' THEN 40
         WHEN 'promotion_campaigns' THEN 10
         WHEN 'campaign_registrations' THEN 20
         WHEN 'event_promotions' THEN 30
         WHEN 'sponsored_placements' THEN 40
         WHEN 'vendor_announcements' THEN 50
         WHEN 'withdrawals' THEN 10
         WHEN 'refunds' THEN 20
         WHEN 'wallet_settings' THEN 30
         WHEN 'wallet_approvers' THEN 40
         WHEN 'payout_reports' THEN 50
         WHEN 'reconciliation' THEN 60
         WHEN 'support_tickets' THEN 10
         WHEN 'chat_reports' THEN 20
         WHEN 'moderation_words' THEN 30
         WHEN 'affiliate' THEN 40
         WHEN 'chatbot' THEN 50
         WHEN 'user_management' THEN 10
         WHEN 'access_control' THEN 20
         WHEN 'staff_conduct' THEN 30
         WHEN 'system_settings' THEN 40
         WHEN 'ai_assistant' THEN 50
         ELSE sort_order
       END,
       icon_key = CASE key
         WHEN 'promotion_campaigns' THEN 'calendar-days'
         WHEN 'vendor_approvals' THEN 'store'
         ELSE icon_key
       END,
       updated_at = now()
 WHERE is_system = TRUE
   AND key IN (
     'overview', 'orders',
     'vendor_approvals', 'catalogue_review', 'kyc_review', 'recommendations',
     'promotion_campaigns', 'campaign_registrations', 'event_promotions',
     'sponsored_placements', 'vendor_announcements',
     'withdrawals', 'refunds', 'wallet_settings', 'wallet_approvers', 'payout_reports', 'reconciliation',
     'support_tickets', 'chat_reports', 'moderation_words', 'affiliate', 'chatbot',
     'user_management', 'access_control', 'staff_conduct', 'system_settings', 'ai_assistant'
   );

NOTIFY pgrst, 'reload schema';
