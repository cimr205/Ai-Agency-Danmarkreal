export const META_SCOPES = [
  'ads_read', 'ads_management', 'business_management',
  // Lead forms belong to Facebook Pages: find them, subscribe them, read the leads.
  'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'pages_manage_ads', 'leads_retrieval',
]

/** Needed to answer comments and messages from content campaigns. */
export const META_COMMENT_SCOPES = [
  'pages_manage_engagement', 'pages_messaging',
  'instagram_basic', 'instagram_manage_comments', 'instagram_manage_messages',
]
