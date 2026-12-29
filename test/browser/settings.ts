import type { Page } from 'playwright';

/** Opens a section of the settings. On a phone the list of the sections is another screen */
export async function openSection(page: Page, name: 'general' | 'editor' | 'security' | 'files' | 'all' | 'about'): Promise<void> {
    if (await page.isVisible('#settings-back')) {
        await page.click('#settings-back');
    }
    await page.click(`#${name}-tab`);
}
