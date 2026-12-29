/**
 * Browsers block window.open() once a request has been awaited after the click,
 * so the tab is opened first and pointed at the payment page afterwards.
 */
export async function openCheckout(getUrl: () => Promise<string>): Promise<void> {
  const tab = window.open('', '_blank');
  if (tab) tab.opener = null;
  try {
    const url = await getUrl();
    if (tab) tab.location.href = url;
    else window.location.assign(url); // pop-ups blocked entirely: use this tab
  } catch (error) {
    tab?.close();
    throw error;
  }
}
