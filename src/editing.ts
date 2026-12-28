/** The same as the Insert Date Time command of the Windows app: the short date and the long time of the user, as in `DateTime.ToString()` */
export function formatDateTime(date: Date, locale?: string): string {
    // Newer browsers separate the time and AM or PM with a narrow space, but Windows uses a normal one
    return `${date.toLocaleDateString(locale)} ${date.toLocaleTimeString(locale)}`.replace(/[\u202f\u00a0]/g, ' ');
}

const pattern = /(?:https?:\/\/|www\.|mailto:)[^\s<>"'`«»“”]+/gi;
const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** The address in the text at this position, or null. The characters after it, as in "(see www.example.com)." are not a part of it */
export function findLink(text: string, position: number): string | null {
    const start = text.lastIndexOf('\n', position - 1) + 1;
    const end = text.indexOf('\n', position);
    for (const match of text.slice(start, end < 0 ? undefined : end).matchAll(pattern)) {
        let link = match[0];
        for (let last = link.at(-1)!; /[.,;:!?…]/.test(last) || pairs[last] && link.split(last).length > link.split(pairs[last]).length; last = link.at(-1)!) {
            link = link.slice(0, -1);
        }
        // Not the place after the last character: a click on the empty part of the line gives it too
        const offset = position - start - match.index;
        if (offset >= 0 && offset < link.length) {
            return toAddress(link);
        }
    }
    return null;
}

function toAddress(link: string): string | null {
    try {
        const { protocol, hostname, href } = new URL(/^www\./i.test(link) ? `https://${link}` : link);
        return protocol === 'mailto:' || (protocol === 'https:' || protocol === 'http:') && hostname !== '' ? href : null;
    } catch {
        return null;
    }
}
