import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, IconButton } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { Chip } from '@/components/Surface';
import { Text } from '@/components/Text';
import { rupees } from '@/lib/format';
import { useSearch, type Filters } from '@/store/search';
import { space } from '@/theme/tokens';

const SORTS: { value: Filters['sort']; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'popular', label: 'Most booked' },
];
const PRICE_CAPS = [300000, 400000, 500000, 700000];

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="secondary">
        {title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>
    </View>
  );
}

export default function FiltersSheet() {
  const current = useSearch((s) => s.filters);
  const [f, setF] = useState<Filters>(current);
  const toggle = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: x[k] === v ? undefined : v }));

  return (
    <Screen
      title="Filters"
      right={<IconButton icon="close" label="Close filters" onPress={() => router.back()} />}
      footer={
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label="Reset" variant="secondary" style={{ flex: 1 }} onPress={() => setF({ q: current.q, sort: 'recommended', onlyAvailable: false })} />
          <Button
            label="Show cars"
            style={{ flex: 2 }}
            onPress={() => {
              useSearch.getState().setFilters(f);
              router.back();
            }}
          />
        </View>
      }
    >
      <Group title="Sort by">
        {SORTS.map((s) => (
          <Chip key={s.value} label={s.label} selected={f.sort === s.value} onPress={() => setF((x) => ({ ...x, sort: s.value }))} />
        ))}
      </Group>
      <Group title="Car type">
        {['Hatchback', 'Sedan', 'SUV', 'Luxury'].map((v) => (
          <Chip key={v} label={v} selected={f.category === v} onPress={() => toggle('category', v)} />
        ))}
      </Group>
      <Group title="Fuel">
        {['Petrol', 'Diesel', 'CNG', 'Electric'].map((v) => (
          <Chip key={v} label={v} selected={f.fuel === v} onPress={() => toggle('fuel', v)} />
        ))}
      </Group>
      <Group title="Transmission">
        {['Manual', 'Automatic'].map((v) => (
          <Chip key={v} label={v} selected={f.transmission === v} onPress={() => toggle('transmission', v)} />
        ))}
      </Group>
      <Group title="Seats">
        {[5, 6, 7].map((v) => (
          <Chip key={v} label={`${v}+ seats`} selected={f.seatsMin === v} onPress={() => toggle('seatsMin', v)} />
        ))}
      </Group>
      <Group title="Price per day">
        {PRICE_CAPS.map((v) => (
          <Chip key={v} label={`Up to ${rupees(v)}`} selected={f.priceMax === v} onPress={() => toggle('priceMax', v)} />
        ))}
      </Group>
    </Screen>
  );
}
