"use client";

import { type RenderProp } from "@ui-sdk/react/primitive";
import * as React from "react";
import { renderWithSlot } from "@/components/ui/render-element";

type OverlayLayerNode = {
	depth: () => number;
	register: (child: OverlayLayerNode) => () => void;
	subscribe: (listener: () => void) => () => void;
};

function createOverlayLayerNode(): OverlayLayerNode {
	const children = new Set<OverlayLayerNode>();
	const listeners = new Set<() => void>();
	const childSubscriptions = new Map<OverlayLayerNode, () => void>();
	let depth = 0;

	const emit = () => {
		for (const listener of listeners) {
			listener();
		}
	};
	const recalculate = () => {
		const next = children.size
			? Math.max(...[...children].map((child) => child.depth() + 1))
			: 0;
		if (next !== depth) {
			depth = next;
			emit();
		}
	};

	return {
		depth: () => depth,
		register(child) {
			children.add(child);
			childSubscriptions.set(child, child.subscribe(recalculate));
			recalculate();
			return () => {
				childSubscriptions.get(child)?.();
				childSubscriptions.delete(child);
				children.delete(child);
				recalculate();
			};
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}


export function overlayContainer(
	container?: Element | DocumentFragment | null,
): Element | DocumentFragment | undefined {
	return container ??
		(typeof document === "undefined" ? undefined : document.body);
}

const OverlayLayerContext = React.createContext<OverlayLayerNode | null>(null);

export function useOverlayPopupLayer() {
	const parent = React.useContext(OverlayLayerContext);
	const nodeRef = React.useRef<OverlayLayerNode | null>(null);
	nodeRef.current ??= createOverlayLayerNode();
	const node = nodeRef.current;
	const stack = React.useSyncExternalStore(
		node.subscribe,
		node.depth,
		node.depth,
	);
	const [ready, setReady] = React.useState(parent === null);

	// A nested overlay that is already open in the parent overlay's first commit
	// must bind after it. Otherwise passive-effect order can put the parent on
	// top of the SDK layer stack and Escape would close the wrong overlay.
	React.useEffect(() => {
		if (parent === null || ready) {
			return;
		}
		const timer = setTimeout(() => setReady(true), 0);
		return () => clearTimeout(timer);
	}, [parent, ready]);

	return {
		nested: parent !== null,
		node,
		parent,
		ready,
		stack,
	};
}

export function OverlayLayerScope({
	children,
	node,
	parent,
}: {
	children: React.ReactNode;
	node: OverlayLayerNode;
	parent: OverlayLayerNode | null;
}) {
	React.useEffect(() => parent?.register(node), [node, parent]);
	return (
		<OverlayLayerContext.Provider value={node}>
			{children}
		</OverlayLayerContext.Provider>
	);
}

// The SDK only relates nested dialogs through their trigger. Kaneo also opens
// pickers imperatively inside sheets and dialogs, so the wrapper keeps the
// incumbent nested-open state itself. Use a private custom property because
// the SDK owns --dialog-stack imperatively on the same element.
export function renderOverlayPopup<State>(
	slot: string,
	render: RenderProp<State> | undefined,
	layer: { nested: boolean; stack: number },
): RenderProp<State> {
	const base = renderWithSlot(slot, render);
	return (props, state) => {
		const next = { ...props } as Record<string, unknown>;
		if (layer.nested) {
			next["data-nested"] = "";
		}
		if (layer.stack > 0) {
			next["data-nested-open"] = "";
		}
		next.style = {
			...(props.style as React.CSSProperties | undefined),
			"--kaneo-dialog-stack": String(layer.stack),
		} as React.CSSProperties;
		return (
			base as (
				props: typeof props,
				state: State,
			) => React.ReactElement
		)(next as typeof props, state);
	};
}
