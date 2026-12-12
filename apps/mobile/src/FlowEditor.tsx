import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, View } from 'react-native';
import { fromDraft, messageOf, newStep, stepHeightKey, stepHeightOptions } from '@desk-flow/core';
import type { DeskLimits, Flow, FlowDraft, Preset, StepDraft } from '@desk-flow/core';
import { Button, Card, Eyebrow, Input, SafeArea, Text } from './ui';

export function FlowEditor({
  initial,
  limits,
  presets,
  save,
  close,
}: {
  initial: FlowDraft;
  limits: DeskLimits | undefined;
  presets: ReadonlyArray<Preset>;
  save: (flow: Flow) => Promise<void>;
  close: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [positionPicker, setPositionPicker] = useState<string>();
  const heightOptions = stepHeightOptions(presets);
  const edit = (index: number, patch: Partial<StepDraft>) =>
    setDraft((current) => ({
      ...current,
      steps: current.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    }));
  const move = (index: number, offset: number) =>
    setDraft((current) => {
      const steps = [...current.steps];
      const target = index + offset;
      [steps[index], steps[target]] = [steps[target], steps[index]];
      return { ...current, steps };
    });
  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!saving) close();
      }}
    >
      <SafeArea className="flex-1 bg-canvas">
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View className="flex-row items-center justify-between border-b border-line px-5 py-3">
            <Text accessibilityRole="header" className="text-xl font-bold">
              {initial.name ? 'Edit flow' : 'New flow'}
            </Text>
            <Button variant="ghost" disabled={saving} onPress={close}>
              <Text>Cancel</Text>
            </Button>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            className="flex-1"
            contentContainerStyle={{ padding: 20, gap: 14 }}
          >
            <Text className="text-sm text-subtle">
              Each step has a countdown. Choose No change to keep the desk where it is.
            </Text>
            <View className="gap-2">
              <Text className="text-sm font-semibold">Flow name</Text>
              <Input
                accessibilityLabel="Flow name"
                value={draft.name}
                editable={!saving}
                maxLength={80}
                onChangeText={(name) => setDraft({ ...draft, name })}
                placeholder="e.g. Morning focus"
              />
            </View>
            {draft.steps.map((step, index) => (
              <Card key={step.id} className="gap-3 p-4">
                <Eyebrow>Step {index + 1}</Eyebrow>
                <View className="flex-row gap-3">
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-sm font-semibold">Name</Text>
                    <Input
                      accessibilityLabel={`Step ${index + 1} name`}
                      value={step.name}
                      editable={!saving}
                      maxLength={80}
                      onChangeText={(name) => edit(index, { name })}
                      placeholder="Step name"
                    />
                  </View>
                  <View className="w-28 gap-1">
                    <Text className="text-sm font-semibold">Duration (min)</Text>
                    <Input
                      accessibilityLabel={`Step ${index + 1} duration in minutes`}
                      keyboardType="decimal-pad"
                      value={step.minutes}
                      editable={!saving}
                      onChangeText={(minutes) => edit(index, { minutes })}
                    />
                  </View>
                </View>
                <View className="gap-1">
                  <Text className="text-sm font-semibold">Height</Text>
                  <View className="flex-row gap-3">
                    <Button
                      variant="outline"
                      className="min-w-0 flex-1 justify-between bg-control"
                      disabled={saving}
                      accessibilityLabel={`Height for step ${index + 1}`}
                      accessibilityValue={{
                        text: heightOptions.find(({ key }) => key === stepHeightKey(step.height))?.label,
                      }}
                      accessibilityState={{ expanded: positionPicker === step.id, disabled: saving }}
                      onPress={() => setPositionPicker(positionPicker === step.id ? undefined : step.id)}
                    >
                      <Text className="flex-1 text-left" numberOfLines={1}>
                        {heightOptions.find(({ key }) => key === stepHeightKey(step.height))?.label}
                      </Text>
                      <Text accessible={false}>{positionPicker === step.id ? '⌃' : '⌄'}</Text>
                    </Button>
                    {step.height.kind === 'custom' && (
                      <Input
                        className="w-28"
                        accessibilityLabel={`Custom height for step ${index + 1} in centimeters`}
                        placeholder="Height (cm)"
                        keyboardType="decimal-pad"
                        value={step.height.text}
                        editable={!saving}
                        onChangeText={(text) => edit(index, { height: { kind: 'custom', text } })}
                      />
                    )}
                  </View>
                </View>
                {positionPicker === step.id && (
                  <View
                    className="gap-1 rounded-xl border border-line bg-control p-1"
                    accessibilityRole="radiogroup"
                    accessibilityLabel={`Height options for step ${index + 1}`}
                  >
                    {heightOptions.map(({ key, label, height }) => {
                      const selected = key === stepHeightKey(step.height);
                      return (
                        <Button
                          key={key}
                          variant="ghost"
                          className={selected ? 'justify-start bg-muted' : 'justify-start'}
                          disabled={saving}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected, disabled: saving }}
                          onPress={() => {
                            if (!selected) edit(index, { height });
                            setPositionPicker(undefined);
                          }}
                        >
                          <Text className="w-4 text-accent" accessible={false}>
                            {selected ? '✓' : ''}
                          </Text>
                          <Text className="ml-2 flex-1 text-left">{label}</Text>
                        </Button>
                      );
                    })}
                  </View>
                )}
                <View className="flex-row flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    disabled={saving || index === 0}
                    onPress={() => move(index, -1)}
                    accessibilityLabel={`Move step ${index + 1} up`}
                  >
                    <Text>Up</Text>
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={saving || index === draft.steps.length - 1}
                    onPress={() => move(index, 1)}
                    accessibilityLabel={`Move step ${index + 1} down`}
                  >
                    <Text>Down</Text>
                  </Button>
                  <Button
                    variant="danger"
                    disabled={saving || draft.steps.length === 1}
                    onPress={() =>
                      setDraft({ ...draft, steps: draft.steps.filter((entry) => entry.id !== step.id) })
                    }
                    accessibilityLabel={`Remove step ${index + 1}`}
                  >
                    <Text>Remove</Text>
                  </Button>
                </View>
              </Card>
            ))}
            <Button
              variant="outline"
              disabled={saving || draft.steps.length >= 50}
              onPress={() => setDraft({ ...draft, steps: [...draft.steps, newStep()] })}
            >
              <Text>+ Add step</Text>
            </Button>
          </ScrollView>
          <View className="gap-2 border-t border-line px-5 py-3">
            {error ? (
              <Text accessibilityRole="alert" className="text-warning">
                {error}
              </Text>
            ) : null}
            <Button
              disabled={saving}
              onPress={async () => {
                setSaving(true);
                setError('');
                try {
                  await save(fromDraft(draft, limits));
                  close();
                } catch (cause) {
                  setError(messageOf(cause));
                } finally {
                  setSaving(false);
                }
              }}
            >
              <Text>{saving ? 'Saving…' : 'Save flow'}</Text>
            </Button>
          </View>
        </KeyboardAvoidingView>
      </SafeArea>
    </Modal>
  );
}
