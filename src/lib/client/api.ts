/** JSON calls to duwu's own API. Errors carry the server's message. */

export class ApiFailure extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, {
			method,
			headers: body instanceof FormData || body === undefined ? undefined : { 'Content-Type': 'application/json' },
			body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiFailure('Can’t reach duwu. Check your connection and try again.', 0);
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiFailure(data.error ?? `Something went wrong (${res.status})`, res.status);
	return data as T;
}

export const api = {
	get: <T>(path: string) => request<T>('GET', path),
	post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
	patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
	del: <T>(path: string) => request<T>('DELETE', path)
};

export function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}
