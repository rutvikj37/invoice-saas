import React, { forwardRef, useState } from 'react';

/**
 * <input type="number"> that can be emptied while typing. Forms keep a number, so
 * clearing a plain input turned straight back into 0 and left "05" when typing on.
 * Here a 0 disappears on focus, and the form's value shows again on leaving.
 */
export const NumberInput = forwardRef(function NumberInput({ value, onChange, onFocus, onBlur, readOnly, ...rest }, ref) {
  const [text, setText] = useState(null); // what is being typed; null = not being edited
  // When the form changes the number itself (e.g. caps it at the balance due), show the form's.
  const typing = text !== null && (text === '' || Number(text) === Number(value || 0));
  return (
    <input
      {...rest}
      ref={ref}
      type="number"
      readOnly={readOnly}
      value={typing ? text : value ?? ''}
      onFocus={(e) => {
        if (!readOnly) setText(Number(value || 0) === 0 ? '' : String(value));
        onFocus?.(e);
      }}
      onChange={(e) => {
        setText(e.target.value);
        onChange?.(e);
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
    />
  );
});
