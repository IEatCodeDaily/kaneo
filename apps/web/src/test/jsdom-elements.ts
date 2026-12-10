// jsdom exposes a partial popover API but never puts the element in a real
// top layer; its popover UA rule keeps the part display:none forever. Drop
// the attribute when the SDK asks to show it. Its visibility check is also
// layout-backed, so ordinary controls look invisible in jsdom even though a
// browser would lay them out. Approximate the browser contract for style and
// connection state, without pretending hidden or display:none nodes are seen.
if (typeof HTMLElement !== "undefined") {
	HTMLElement.prototype.showPopover = function showPopover() {
		this.removeAttribute("popover");
	};
	HTMLElement.prototype.hidePopover = () => {};
	HTMLElement.prototype.checkVisibility = function checkVisibility() {
		if (!this.isConnected) {
			return false;
		}
		for (let node: Element | null = this; node; node = node.parentElement) {
			if (node.hasAttribute("hidden")) {
				return false;
			}
			const style = node.ownerDocument.defaultView?.getComputedStyle(node);
			if (
				style?.display === "none" ||
				style?.visibility === "hidden" ||
				style?.visibility === "collapse"
			) {
				return false;
			}
		}
		return true;
	};
}
