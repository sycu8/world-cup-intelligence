import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import { PlayerPage } from '../app/pages/PlayerPage';
import { PlayerBoards } from '../app/components/leagues/PlayerBoards';
import { api } from '../app/lib/api';

vi.mock('../app/lib/i18n/I18nContext', () => ({ useI18n: () => ({ mode: 'vi', t: (s: string) => s }) }));
vi.mock('../app/lib/api', () => ({ api: {player: vi.fn(),playerForm:vi.fn(),playerStats:vi.fn(),comparisonPlayers:vi.fn()} }));

it('shows partial coverage and links a card leader to the correct player profile', async () => {
  vi.mocked(api.playerStats).mockResolvedValue({data:{
    coverage:{total:166,covered:5,updatedAt:null},source:'ESPN',assistsAvailable:true,
    leaders:[{id:'p-1',name:'Forward',club:'Barcelona',metric:'yellow',rank:1,total:2}],
  }});
  render(<MemoryRouter><PlayerBoards slug="la-liga" vi /></MemoryRouter>);
  expect(await screen.findByText(/5\/166/)).toBeTruthy();
  await userEvent.setup().click(screen.getByRole('button',{name:'Thẻ vàng'}));
  expect(screen.getByRole('link').getAttribute('href')).toBe('/players/p-1');
});

it('keeps missing VPF assists distinct from zero in a profile', async () => {
  vi.mocked(api.player).mockResolvedValue({data:{id:'p-1',name:'Daniel'}});
  vi.mocked(api.playerForm).mockResolvedValue({data:{playerId:'p-1',startsOnly:false,
    minutesLast5:null,formScore:null,league:{slug:'v-league-1',name:'V.League',nameVi:'V.League',season:'2026-2027'},
    scorer:null,games:[{matchId:'m-1',kickoff:'2026-12-19T10:00:00Z',home:'Hà Tĩnh',away:'Ninh Bình',
      homeScore:0,awayScore:1,atHome:1,starter:1,position:null,minutes:null,goals:0,assists:null,
      yellow:0,red:0,clean:null,sourceUrl:'https://vpf.vn/match/example/'}]}});
  render(<MemoryRouter initialEntries={['/players/p-1']}><Routes>
    <Route path="/players/:playerId" element={<PlayerPage/>}/>
  </Routes></MemoryRouter>);
  expect(await screen.findByText('Thua')).toBeTruthy();
  expect(screen.getAllByText('—')).toHaveLength(2);
  expect(screen.getByRole('link',{name:/Ninh Bình/}).getAttribute('href')).toBe('/matches/m-1');
  expect(screen.queryByText(/420/)).toBeNull();
});

function comparison(initial = '/players/fm-1') {
  vi.mocked(api.player).mockImplementation(async id => ({data:{id,name:id === 'fm-1' ? 'Raphinha' : 'Đặng Nguyễn'}}));
  vi.mocked(api.playerForm).mockImplementation(async id => ({data:{
    playerId:id, startsOnly:false, formScore:null, minutesLast5:id === 'fm-1' ? 90 : null,
    league:id === 'fm-1' ? {slug:'la-liga',name:'La Liga',nameVi:'La Liga',season:'2026-2027'} :
      {slug:'v-league-1',name:'V.League',nameVi:'V.League',season:'2026-2027'},
    scorer:id === 'fm-1' ? {goals:24,rank:1,alias:'espn-1',club:'Barcelona',source:'fotmob',photo:null,updatedAt:'today'} : null,
    games:[{matchId:'m-1',kickoff:'2026-12-19T10:00:00Z',home:'A',away:'B',homeScore:2,awayScore:1,
      atHome:1,starter:1,position:null,minutes:id === 'fm-1' ? 90 : null,goals:2,
      assists:id === 'fm-1' ? 0 : null,yellow:0,red:0,clean:null,sourceUrl:null}],
  }}));
  vi.mocked(api.comparisonPlayers).mockImplementation(async slug => ({ data:slug === 'la-liga'
    ? [{id:'espn-1',name:'Duplicate',club:'Barcelona'}]
    : [{id:'v-2',name:'Đặng Nguyễn',club:'Hà Nội'}] }));
  render(<MemoryRouter initialEntries={[initial]}><Routes>
    <Route path="/players/:playerId" element={<PlayerPage/>}/>
  </Routes></MemoryRouter>);
}

it('selects across leagues by unaccented name, compares null vs zero, and shares a reversed pair', async () => {
  comparison();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button',{name:/Chọn cầu thủ/}));
  expect(await screen.findByText('Không tìm thấy cầu thủ.')).toBeTruthy();
  await user.selectOptions(screen.getByRole('combobox'),'v-league-1');
  await user.type(screen.getByRole('searchbox'),'dang nguyen');
  await user.click(await screen.findByRole('button',{name:/Đặng Nguyễn/}));
  const row = await screen.findByRole('row',{name:/Kiến tạo/});
  expect(Array.from(row.querySelectorAll('td'), cell => cell.textContent)).toEqual(['0','—']);
  expect(screen.getByRole('row',{name:/Bàn\/90 phút/})).toHaveTextContent('2.00—');
  expect(screen.getByRole('link',{name:/Đổi vị trí/})).toHaveAttribute('href','/players/v-2?compare=fm-1');
  await user.click(screen.getByRole('button',{name:'Xóa so sánh'}));
  expect(screen.queryByRole('table')).toBeNull();
});

it('guards against comparing a player with their alternate provider ID via URL', async () => {
  comparison('/players/fm-1?compare=espn-1');
  expect(await screen.findByRole('alert')).toHaveTextContent('Hãy chọn cầu thủ khác.');
  expect(screen.queryByRole('table')).toBeNull();
});
