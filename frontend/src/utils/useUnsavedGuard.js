import { useCallback, useEffect, useRef } from 'react';
import { confirmAction } from '../components/ui/feedback.jsx';

/**
 * Warns before leaving a form with unsaved edits.
 * Attach `formRef` to the form's root element: any typing/change inside it marks the form dirty.
 * Call `markClean()` right before navigating away after a successful save.
 * Works with <BrowserRouter> (no data router needed): guards tab close/reload and in-app link clicks.
 */
export function useUnsavedGuard(message = 'You have unsaved changes. Leave this page and lose them?') {
  const formRef = useRef(null);
  const dirty = useRef(false);

  const markClean = useCallback(() => {
    dirty.current = false;
  }, []);

  useEffect(() => {
    // Listen on document so a form that renders after a loading state is still tracked.
    const onEdit = (e) => {
      if (e.isTrusted && formRef.current?.contains(e.target)) dirty.current = true;
    };
    document.addEventListener('input', onEdit, true);
    document.addEventListener('change', onEdit, true);

    const onBeforeUnload = (e) => {
      if (!dirty.current) return undefined;
      e.preventDefault();
      e.returnValue = message;
      return message;
    };

    const onClick = async (e) => {
      if (!dirty.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      if (await confirmAction(message, { title: 'Discard unsaved changes?', confirmLabel: 'Discard & leave' })) {
        dirty.current = false;
        a.click();
      }
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('input', onEdit, true);
      document.removeEventListener('change', onEdit, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [message]);

  return { formRef, markClean, isDirty: () => dirty.current };
}
