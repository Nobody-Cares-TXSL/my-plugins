declare module 'claude-code' {
  interface PluginState {
    'diff-changes': {
      featureSwitch: Record<string, boolean>
      reviewModes: Record<string, 'edit'|'round'>
      pickerLaunch: {
        id: string
        expires: number
        control: { cwd: string; name: string } | null
        cancelled: boolean
      } | null
    }
  }
}
