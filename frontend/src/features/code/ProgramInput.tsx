import React, { useId } from 'react';

/** Browser Python cannot pause for typing, so the lines for input() are entered before the run. */
export const ProgramInput: React.FC<{ value: string; onChange: (value: string) => void }> = ({ value, onChange }) => {
  const id = useId();
  return (
    <div className="cr-input">
      <label htmlFor={id}>Input for the program, one line for each input() call</label>
      <textarea id={id} rows={3} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
};
