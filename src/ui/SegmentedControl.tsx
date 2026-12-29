import { useId } from 'react'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'

interface SegmentedControlProps<Value extends string> {
  label: string
  options: readonly { value: Value; label: string }[]
  value: string
  onChange: (value: Value) => void
}

/** A labelled radio group shown as a row of segments. Exactly one option is selected. */
export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedControlProps<Value>) {
  const labelId = useId()

  return (
    <div className="choice-field">
      <span id={labelId} className="field-label">{label}</span>
      <RadioGroup
        className="segmented-control"
        aria-labelledby={labelId}
        value={value}
        onValueChange={(next) => onChange(next as Value)}
      >
        {options.map((option) => (
          <Radio.Root key={option.value} value={option.value} className="segment">
            {option.label}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  )
}
