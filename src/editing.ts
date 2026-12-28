/** The same as the Insert Date Time command of the Windows app: the short date and the long time of the user, as in `DateTime.ToString()` */
export function formatDateTime(date: Date, locale?: string): string {
    // Newer browsers separate the time and AM or PM with a narrow space, but Windows uses a normal one
    return `${date.toLocaleDateString(locale)} ${date.toLocaleTimeString(locale)}`.replace(/[\u202f\u00a0]/g, ' ');
}
